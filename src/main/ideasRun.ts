/**
 * The Ideas pipeline proper: brief (usage, then conversations) -> leak check ->
 * proposers -> reviewer -> director -> one in-memory report. No electron, no
 * child process of its own: every effect comes in through IdeasDeps, which is
 * why tests drive it with fakes. The lifecycle around it (one run at a time,
 * cancel, the daily start, the IPC entry points) is in ideas.ts, which
 * re-exports this module's public names.
 *
 * Privacy boundaries, which are the point of this module:
 * - Raw prompt text reaches only the brief-conversations agent.
 * - Only leak-checked briefs travel further. A matched name is replaced with
 *   "[name]"; an observation whose match cannot be cut out cleanly is dropped
 *   whole. The matched term is never stored, logged or shown: only two counts.
 * - The Market agent (the only one with web tools) is given the usage section
 *   and the feature list, and of the past dismissals only those of market-lens
 *   ideas, with any reason that matches a private term left out. That is a
 *   structural boundary: conversation-derived text is never put in its prompt,
 *   and every other lens's ideas are conversation-derived because they saw the
 *   conversations section.
 * - The report keeps the brief's observations only as they left the leak
 *   check (redacted, residual hits dropped), so cited evidence can be read.
 * - Agent failure details (claude's stderr / result text) are not persisted:
 *   stage notes are fixed sentences chosen by reason.
 */

import type { AgentOutcome, AgentCall } from "./ideasAgent"
import { buildTerms, findLeaks, redactLeaks } from "./ideasLeak"
import { briefPrompt, directPrompt, proposePrompt, reviewPrompt, DEVDECK_FEATURES, DEVDECK_IDENTITY } from "./ideasPrompts"
import { ideaId, parseBrief, parseDirect, parseIdeas, parseReview } from "./ideasParse"
import type {
    Brief,
    DecisionRec,
    Dropped,
    Finalist,
    Idea,
    IdeasReport,
    IdeasSettings,
    Lens,
    Observation,
    StageName,
    StageResult,
    StageStatus
} from "../shared/ideas"

const PROPOSER_CONCURRENCY = 2
const FINALISTS_MAX = 5
const LENSES: readonly Lens[] = ["friction", "manual", "market", "subtraction"]
const LENS_LABEL: Record<Lens, string> = {
    friction: "friction",
    manual: "repeated-manual-work",
    market: "market research",
    subtraction: "subtraction"
}

/** What runIdeas needs from the world. The real wiring is in startRun; tests pass fakes. */
export interface IdeasDeps {
    now(): number
    runAgent: (c: Omit<AgentCall, "signal" | "cwd" | "model" | "timeoutMs">, stage: StageName) => Promise<AgentOutcome>
    /** `note`, when set, is recorded on the gather stage (e.g. a weaker leak check). */
    gather(): Promise<{ usage: string; crashes: string; prompts: string; terms: string[]; note?: string }>
    settings: IdeasSettings
    decisions: DecisionRec[]
    onStage(s: StageName): void
    /** The app's own env had NODE_OPTIONS, which the agents do not inherit. */
    nodeOptionsDropped?: boolean
}

/** Thrown (and only caught by startRun) when the run is cancelled: no report is written. */
export class IdeasCancelled extends Error {
    constructor() {
        super("ideas run cancelled")
        this.name = "IdeasCancelled"
    }
}

function failStatus(o: AgentOutcome): StageStatus {
    return !o.ok && o.reason === "timeout" ? "timeout" : "failed"
}

/** Said once on a failed stage, since the scrub is otherwise invisible. */
export const NODE_OPTIONS_NOTE =
    "NODE_OPTIONS is not passed to Ideas agents; if you rely on it for a proxy's certificate, set NODE_EXTRA_CA_CERTS instead, which is passed."

/**
 * A fixed sentence per failure reason. claude's own `detail` text is never
 * persisted.
 */
function failNote(o: AgentOutcome): string {
    if (o.ok) return "no usable answer"
    switch (o.reason) {
        case "timeout":
            return "timed out"
        case "auth":
            return "claude is not signed in"
        case "envelope":
            return "claude's answer could not be read"
        default:
            return "claude exited with an error"
    }
}

/** The verb for an incomplete line: "timed out" or "failed". The reason itself is in the stage note. */
function verbFor(o: AgentOutcome): string {
    return !o.ok && o.reason === "timeout" ? "timed out" : "failed"
}

function observationsText(obs: Observation[]): string {
    return obs.map((o) => `${o.id}. ${o.text}`).join("\n")
}

/** Run tasks with at most `limit` in flight; results in input order. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
    const out: T[] = new Array(tasks.length)
    let next = 0
    const worker = async (): Promise<void> => {
        while (next < tasks.length) {
            const i = next++
            out[i] = await tasks[i]()
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
    return out
}

/** How many dismissed decisions a proposer or reviewer prompt carries. */
export const MAX_DISMISSED_IN_PROMPT = 30

/**
 * The newest dismissed decisions (by `at`), capped. decisions.json only grows,
 * so without a cap every dismissal ever made rides into every prompt: the
 * prompt grows without bound and old, stale reasons crowd out recent ones.
 * `keep` filters before the cap, so a lens-specific list gets its own 30.
 */
function newestDismissed(decisions: DecisionRec[], keep: (d: DecisionRec) => boolean = () => true): DecisionRec[] {
    return decisions
        .filter((d) => d.decision === "dismissed" && keep(d))
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_DISMISSED_IN_PROMPT)
}

/**
 * The past dismissals the Market agent may see: only ideas that came from the
 * market lens (recognisable because an idea id is a hash of lens + title), and
 * their reasons only when the leak check finds nothing in them. Every other
 * lens's ideas were made with the conversations section in view.
 */
function marketDismissals(decisions: DecisionRec[], terms: string[]): DecisionRec[] {
    return newestDismissed(decisions, (d) => ideaId("market", d.title) === d.ideaId)
        .map((d) =>
            d.reason && findLeaks(`${d.title}\n${d.reason}`, terms).length > 0 ? { ...d, reason: undefined } : d
        )
        .filter((d) => findLeaks(d.title, terms).length === 0)
}

/**
 * Run the pipeline once and return the report (with `id` left empty: the
 * caller names it when it is written). Never throws for a stage failure: each
 * non-ok stage adds one sentence to `incomplete`. Throws IdeasCancelled when
 * `signal` aborts, at the first await that notices.
 */
export async function runIdeas(deps: IdeasDeps, signal: AbortSignal): Promise<IdeasReport> {
    const startedAt = deps.now()
    const stages: StageResult[] = []
    const incomplete: string[] = []
    const finalists: Finalist[] = []
    const dropped: Dropped[] = []
    let tokens = 0
    /** Set right after the leak check: only post-redaction text is ever stored. */
    let brief: Brief | undefined
    const { settings, decisions } = deps

    const checkAbort = (): void => {
        if (signal.aborted) throw new IdeasCancelled()
    }
    /** An agent failed in a way a dropped NODE_OPTIONS could explain. */
    let nodeOptionsHint = false
    const finish = (): IdeasReport => {
        if (nodeOptionsHint && !incomplete.includes(NODE_OPTIONS_NOTE)) incomplete.push(NODE_OPTIONS_NOTE)
        return report()
    }
    const report = (): IdeasReport => ({
        id: "",
        startedAt,
        finishedAt: deps.now(),
        model: settings.model,
        finalists,
        dropped,
        stages,
        incomplete,
        tokens,
        ...(brief ? { brief } : {})
    })
    const record = (stage: StageName, status: StageStatus, t0: number, extra?: { tokens?: number; note?: string }): void => {
        stages.push({ stage, status, ms: Math.max(0, deps.now() - t0), ...extra })
    }
    /** One agent call; a cancelled outcome or an abort during it ends the run. */
    const call = async (stage: StageName, p: { system: string; user: string }, tools: "none" | "web"): Promise<AgentOutcome> => {
        checkAbort()
        const o = await deps.runAgent({ system: p.system, user: p.user, tools }, stage)
        checkAbort()
        if (!o.ok && o.reason === "cancelled") throw new IdeasCancelled()
        if (o.ok) tokens += o.tokens
        // A generic exit or an unreadable answer is where a TLS failure from the
        // scrubbed NODE_OPTIONS lands; a timeout or sign-in problem is not
        // explained by it. Said once per run (see finish), not per stage.
        else if (deps.nodeOptionsDropped && (o.reason === "exit" || o.reason === "envelope")) nodeOptionsHint = true
        return o
    }

    // 1. Gather
    checkAbort()
    deps.onStage("gather")
    let t0 = deps.now()
    let g: Awaited<ReturnType<IdeasDeps["gather"]>>
    try {
        g = await deps.gather()
    } catch {
        checkAbort()
        record("gather", "failed", t0, { note: "could not read local data" })
        incomplete.push("DevDeck could not read the local data it needs for the leak check, so no ideas were made.")
        return finish()
    }
    checkAbort()
    record("gather", "ok", t0, g.note ? { note: g.note } : undefined)

    // 2. Brief, usage section. Without it there is nothing to propose from.
    deps.onStage("brief-usage")
    t0 = deps.now()
    const bu = await call("brief-usage", briefPrompt("usage", `${g.usage}\n\n${g.crashes}`), "none")
    const usageObs = bu.ok ? parseBrief(bu.text, "U") : null
    if (!bu.ok || usageObs === null) {
        const note = bu.ok ? "no usable answer" : failNote(bu)
        record("brief-usage", bu.ok ? "failed" : failStatus(bu), t0, { note, tokens: bu.ok ? bu.tokens : undefined })
        incomplete.push(`The usage brief failed (${note}), so no ideas were made.`)
        return finish()
    }
    record("brief-usage", "ok", t0, { tokens: bu.tokens })

    // 3. Brief, conversations section: a separate call, so transcript text
    // cannot leak into the usage section.
    let convObs: Observation[] = []
    t0 = deps.now()
    if (!settings.includeConversations) {
        record("brief-conversations", "skipped", t0, { note: "conversations are turned off in Settings" })
    } else if (!g.prompts.trim()) {
        record("brief-conversations", "skipped", t0, { note: "no prompts from the last 7 days" })
    } else {
        deps.onStage("brief-conversations")
        const bc = await call("brief-conversations", briefPrompt("conversations", g.prompts), "none")
        const parsed = bc.ok ? parseBrief(bc.text, "C") : null
        if (!bc.ok || parsed === null) {
            const note = bc.ok ? "no usable answer" : failNote(bc)
            record("brief-conversations", bc.ok ? "failed" : failStatus(bc), t0, { note, tokens: bc.ok ? bc.tokens : undefined })
            incomplete.push(`The conversations brief failed (${note}), so these ideas come from your usage only.`)
        } else {
            convObs = parsed
            record("brief-conversations", "ok", t0, { tokens: bc.tokens })
        }
    }

    // 4. Leak check over both sections: redact and continue (user decision
    // 2026-12-15; stopping on ordinary-word folder names stopped every run).
    // Each observation has its direct matches replaced with "[name]"; one with a
    // match only the folded/squashed views see is dropped whole, because that
    // match has no clean span to cut. Surviving observations keep their ids
    // (U1, U3...), so a proposer's evidence citations stay consistent and the
    // valid-id sets below are exactly the survivors. The matched term goes
    // nowhere: not into a note, a log line, or the report. Only counts do.
    checkAbort()
    deps.onStage("leak")
    t0 = deps.now()
    let redactedCount = 0
    let droppedCount = 0
    const clean = (obs: Observation[]): Observation[] => {
        const kept: Observation[] = []
        for (const o of obs) {
            const r = redactLeaks(o.text, g.terms)
            if (r.residual) {
                droppedCount++
                continue
            }
            redactedCount += r.redacted
            kept.push({ id: o.id, text: r.text })
        }
        return kept
    }
    const usageClean = clean(usageObs)
    convObs = clean(convObs)
    brief = { usage: usageClean, conversations: convObs }
    const changed = redactedCount + droppedCount > 0
    record("leak", "ok", t0, changed ? { note: `redacted ${redactedCount} name(s), dropped ${droppedCount} observation(s)` } : undefined)
    if (usageClean.length === 0 && usageObs.length > 0) {
        // Like an empty usage brief: there is nothing to propose from. The brief
        // stage is marked failed (the leak check itself worked), with a fixed
        // note and no term.
        const bi = stages.findIndex((st) => st.stage === "brief-usage")
        if (bi >= 0) stages[bi] = { ...stages[bi], status: "failed", note: "nothing left after private names were removed" }
        incomplete.push("Every observation in the usage brief named something DevDeck treats as private, so no ideas were made.")
        return finish()
    }
    const usageText = observationsText(usageClean)
    const convText = observationsText(convObs)

    // 5. Proposers, at most 2 at a time.
    const usageIds = new Set(usageClean.map((o) => o.id))
    const allIds = new Set([...usageIds, ...convObs.map((o) => o.id)])
    const fullBrief = convObs.length > 0 ? `${usageText}\n${convText}` : usageText
    const ideasPool: Idea[] = []
    const marketDismissed = marketDismissals(decisions, g.terms)
    const recentDismissed = newestDismissed(decisions)
    const tasks: (() => Promise<void>)[] = []
    for (const lens of LENSES) {
        const stage: StageName = `propose-${lens}`
        if (lens === "market" && !settings.includeWeb) {
            record(stage, "skipped", deps.now(), { note: "web research is turned off in Settings" })
            continue
        }
        if (lens === "manual" && convObs.length === 0) {
            record(stage, "skipped", deps.now(), { note: "no conversation observations" })
            continue
        }
        const lensFailed = (verb: string): void => {
            incomplete.push(
                lens === "market"
                    ? `Market research ${verb}, so these ideas come from your own usage only.`
                    : `The ${LENS_LABEL[lens]} proposer ${verb}, so no ${LENS_LABEL[lens]} ideas are included.`
            )
        }
        tasks.push(async () => {
            checkAbort()
            deps.onStage(stage)
            const ts = deps.now()
            // One proposer's unexpected throw must cost that lens, not the run:
            // pool() would otherwise reject and every other lens's ideas be lost.
            // Cancellation is the exception and still propagates.
            try {
                // Market: ONLY the usage section. This is the structural boundary that
                // keeps conversation-derived text out of the only agent with web access.
                const prompt =
                    lens === "market"
                        ? proposePrompt(lens, usageText, DEVDECK_FEATURES, marketDismissed)
                        : proposePrompt(lens, fullBrief, DEVDECK_FEATURES, recentDismissed)
                const o = await call(stage, prompt, lens === "market" ? "web" : "none")
                if (!o.ok) {
                    record(stage, failStatus(o), ts, { note: failNote(o) })
                    lensFailed(verbFor(o))
                    return
                }
                const parsed = parseIdeas(o.text, lens, lens === "market" ? usageIds : allIds)
                ideasPool.push(...parsed.ideas)
                dropped.push(...parsed.dropped)
                record(stage, "ok", ts, { tokens: o.tokens, note: `${parsed.ideas.length} idea(s)` })
            } catch (err) {
                if (err instanceof IdeasCancelled) throw err
                checkAbort()
                // A fixed note: the error's message could carry text from the run.
                record(stage, "failed", ts, { note: "stopped with an internal error" })
                lensFailed("failed")
            }
        })
    }
    await pool(tasks, PROPOSER_CONCURRENCY)
    checkAbort()
    // Proposers finish in any order; a stable order keeps the fallback ranking
    // and the report deterministic.
    ideasPool.sort((a, b) => LENSES.indexOf(a.lens) - LENSES.indexOf(b.lens))
    stages.sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage))

    if (ideasPool.length === 0) {
        incomplete.push("No proposer returned an idea backed by evidence, so there was nothing to review.")
        return finish()
    }

    // 6. Review. A failure falls back to the proposers' ideas, unranked.
    deps.onStage("review")
    t0 = deps.now()
    const rv = await call("review", reviewPrompt(ideasPool, recentDismissed), "none")
    const review = rv.ok ? parseReview(rv.text, ideasPool) : null
    let picked: Finalist[]
    if (review && review.finalists.length > 0) {
        record("review", "ok", t0, { tokens: rv.ok ? rv.tokens : undefined })
        picked = review.finalists.map((f) => ({ ...f, ruling: "stretches" as const, rulingNote: "" }))
        dropped.push(...review.dropped)
    } else {
        const note = rv.ok ? (review ? "picked no finalists" : "no usable answer") : failNote(rv)
        record("review", rv.ok ? "failed" : failStatus(rv), t0, { note, tokens: rv.ok ? rv.tokens : undefined })
        incomplete.push(`The review ${verbFor(rv)}, so these ideas are unranked and were not reviewed.`)
        picked = ideasPool.slice(0, FINALISTS_MAX).map((i, n) => ({
            ...i,
            rank: n + 1,
            why: "not reviewed",
            ruling: "stretches" as const,
            rulingNote: "not reviewed"
        }))
        for (const i of ideasPool.slice(FINALISTS_MAX)) dropped.push({ id: i.id, title: i.title, reason: "not reviewed: over the limit of 5" })
    }

    // 7. Direct. `forbidden` finalists move to dropped.
    deps.onStage("direct")
    t0 = deps.now()
    const dr = await call("direct", directPrompt(picked, DEVDECK_IDENTITY), "none")
    const ruled = dr.ok ? parseDirect(dr.text, picked) : null
    if (ruled) {
        record("direct", "ok", t0, { tokens: dr.ok ? dr.tokens : undefined })
    } else {
        const note = dr.ok ? "no usable answer" : failNote(dr)
        record("direct", dr.ok ? "failed" : failStatus(dr), t0, { note, tokens: dr.ok ? dr.tokens : undefined })
        incomplete.push(`The product direction check ${verbFor(dr)}, so these ideas have no ruling.`)
    }
    for (const f of ruled ?? picked.map((p) => ({ ...p, ruling: "stretches" as const, rulingNote: p.rulingNote || "no ruling" }))) {
        if (f.ruling === "forbidden") {
            dropped.push({ id: f.id, title: f.title, reason: `forbidden: ${f.rulingNote || "against the product's identity"}` })
            continue
        }
        finalists.push({ ...f, rank: finalists.length + 1 })
    }
    return finish()
}

const STAGE_ORDER: StageName[] = [
    "gather",
    "brief-usage",
    "brief-conversations",
    "leak",
    "propose-friction",
    "propose-manual",
    "propose-market",
    "propose-subtraction",
    "review",
    "direct"
]
