/**
 * The Ideas run: gather -> brief (usage, then conversations) -> leak check ->
 * proposers -> reviewer -> director -> one report on disk. Plus the run's
 * lifecycle (one at a time, cancellable, a daily automatic start) and the
 * validated entry points the ideas:* IPC calls.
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

import { BrowserWindow } from "electron"
import { spawn } from "child_process"
import { homedir } from "os"
import { join } from "path"
import { mkdirSync } from "fs"
import { rm } from "fs/promises"
import * as agent from "./ideasAgent"
import type { AgentCall, AgentOutcome, ClaudeLookup } from "./ideasAgent"
import { extractPrompts, listFolderTerms, readIdeasSettings, summarizeCrashes, summarizeUsage } from "./ideasGather"
import { buildTerms, findLeaks, redactLeaks } from "./ideasLeak"
import { briefPrompt, directPrompt, proposePrompt, reviewPrompt, DEVDECK_FEATURES, DEVDECK_IDENTITY } from "./ideasPrompts"
import { ideaId, parseBrief, parseDirect, parseIdeas, parseReview } from "./ideasParse"
import { listProjects } from "./projects"
import { oldestUsageAt, readUsage, track } from "./usageLog"
import * as store from "./ideasStore"
import type {
    Brief,
    Decision,
    DecisionRec,
    Dropped,
    Finalist,
    GenerateResult,
    Idea,
    IdeasReport,
    IdeasSettings,
    IdeasStatus,
    Lens,
    Observation,
    StageName,
    StageResult,
    StageStatus
} from "../shared/ideas"

export { listReports, getReport, isIdeasId } from "./ideasStore"

const MIN = 60_000
/** Per-stage agent timeouts, from the brief. */
function timeoutFor(stage: StageName): number {
    if (stage === "brief-usage" || stage === "brief-conversations") return 3 * MIN
    if (stage === "propose-market") return 10 * MIN
    if (stage.startsWith("propose-")) return 6 * MIN
    if (stage === "review") return 4 * MIN
    return 3 * MIN
}
const AUTO_AFTER_MS = 20 * 60 * MIN
const AUTO_DELAY_MS = 3 * MIN
/**
 * The automatic run waits until the usage log covers this much time (or the
 * user has pressed Generate once): a report built from the first minutes of
 * logging would read almost every view as unused.
 */
const AUTO_MIN_LOG_AGE_MS = 3 * 24 * 60 * MIN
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

/** A fixed sentence per failure reason. claude's own `detail` text is never persisted. */
function failNote(o: AgentOutcome): string {
    if (o.ok) return "no usable answer"
    switch (o.reason) {
        case "timeout":
            return "timed out"
        case "auth":
            return "claude is not signed in"
        case "envelope":
            return "claude's answer could not be read"
        case "cancelled":
            return "cancelled"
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
    const finish = (): IdeasReport => ({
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
        // stage is marked failed (not the leak stage, which would read as the
        // legacy "stopped for privacy"), with a fixed note and no term.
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

// ---------------------------------------------------------------------------
// The real gather

/** `git config --global <key>`, or undefined. shell:false: the key is ours, but no shell is needed. */
function gitConfig(key: string): Promise<string | undefined> {
    return new Promise((resolve) => {
        let out = ""
        let settled = false
        const done = (v: string | undefined): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(v)
        }
        const timer = setTimeout(() => done(undefined), 5000)
        try {
            const child = spawn("git", ["config", "--global", key], { shell: false, windowsHide: true })
            child.stdout?.on("data", (b: Buffer | string) => {
                if (out.length < 1000) out += b.toString()
            })
            child.on("error", () => done(undefined))
            child.on("close", (code: number | null) => done(code === 0 && out.trim() ? out.trim() : undefined))
        } catch {
            done(undefined)
        }
    })
}

/**
 * Stage 1. Builds the leak-check terms from projects.json, every folder under
 * ~/.claude/projects and the user's git name/email. If projects.json exists
 * but cannot be read, this throws: a leak check missing the project names is
 * not one to run a privacy-sensitive pipeline behind.
 */
async function realGather(
    now: number,
    settings: IdeasSettings
): Promise<{ usage: string; crashes: string; prompts: string; terms: string[]; note?: string }> {
    const projStore = listProjects()
    if (projStore.unreadable) throw new Error("projects.json unreadable")
    const root = join(homedir(), ".claude", "projects")
    // Conversations off means the transcripts are not opened at all: the leak
    // check still needs the folder names, and those come from a directory listing.
    const scratch = store.workRoot()
    const ex = settings.includeConversations
        ? await extractPrompts(root, now, undefined, scratch)
        : { text: "", folders: await listFolderTerms(root, scratch) }
    const [userName, email] = await Promise.all([gitConfig("user.name"), gitConfig("user.email")])
    const terms = buildTerms({
        projects: projStore.projects.map((p) => ({ name: p.name, path: p.path })),
        folders: ex.folders,
        userName,
        email
    })
    return {
        usage: summarizeUsage(readUsage(now), now),
        crashes: summarizeCrashes(),
        prompts: ex.text,
        terms,
        // Said, not hidden: the check is weaker without the user's own name.
        note: userName && email ? undefined : "git name/email unavailable; leak check used project and folder names only"
    }
}

// ---------------------------------------------------------------------------
// Lifecycle

let current: { ac: AbortController; stage?: StageName } | null = null
/** resolveClaude(), cached for the app session. undefined = not resolved yet. */
let claude: ClaudeLookup | undefined
let claudeResolving: Promise<ClaudeLookup> | null = null
let autoTimer: ReturnType<typeof setTimeout> | null = null

/** Never rejects: a lookup that throws is a claude we cannot find. */
function resolveClaudeCached(): Promise<ClaudeLookup> {
    if (claude !== undefined) return Promise.resolve(claude)
    if (!claudeResolving) {
        // Through a .then so a synchronous throw is caught like a rejection.
        claudeResolving = Promise.resolve()
            .then(() => agent.resolveClaude())
            .catch((): ClaudeLookup => ({ state: "missing" }))
            .then((found) => {
                claude = found
                claudeResolving = null
                broadcast()
                return found
            })
    }
    return claudeResolving
}

/** The refusal for a claude known to be unusable, or null. */
function claudeRefusal(): GenerateResult | null {
    if (claude?.state === "missing") return { ok: false, reason: "claude-missing" }
    if (claude?.state === "unsupported") return { ok: false, reason: "claude-unsupported" }
    return null
}

function broadcast(): void {
    const status = getStatus()
    for (const w of BrowserWindow.getAllWindows()) {
        try {
            if (!w.isDestroyed()) w.webContents.send("ideas:changed", status)
        } catch {
            /* window going away */
        }
    }
}

/** Running state, current stage, claude presence and which report is new. */
export function getStatus(): IdeasStatus {
    if (claude === undefined) void resolveClaudeCached()
    const latest = store.listReports()[0]
    const read = store.readIds()
    return {
        running: current !== null,
        stage: current?.stage,
        lastFinishedAt: store.lastFinishedAt(),
        claude: claude === undefined ? "unknown" : claude.state,
        latestReportId: latest?.id,
        unreadReportId: latest && !read.includes(latest.id) ? latest.id : undefined
    }
}

/**
 * Start a run in the background. Says why not when it can't: `running` (this
 * process has one), `claude-missing` / `claude-unsupported` (known missing, or
 * an npm install that could not be resolved; an unknown claude is let through
 * and resolved inside the run, which is the auto path), or `locked`
 * (another process holds run.lock). `ideas:generate` works whether or not the
 * feature is enabled; `enabled` only gates the automatic run.
 */
export function startRun(trigger: "auto" | "manual"): GenerateResult {
    // The automatic run is below normal priority (spec 5.2); one the user asked
    // for is not, since they are waiting on it.
    const lowPriority = trigger === "auto"
    if (current !== null) return { ok: false, reason: "running" }
    const refused = claudeRefusal()
    if (refused) return refused
    if (!store.acquireLock()) return { ok: false, reason: "locked" }
    const ac = new AbortController()
    const run: { ac: AbortController; stage?: StageName } = { ac }
    current = run
    if (trigger === "manual") {
        track("ideas.generate")
        store.recordManualGenerate()
    }
    const startedAt = Date.now()
    const workId = store.nextReportId(startedAt)
    const work = join(store.workRoot(), workId)

    void (async () => {
        try {
            // Debris from a run that died with the process. Safe: we hold the lock.
            await rm(store.workRoot(), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
            const found = await resolveClaudeCached()
            if (found.state !== "found" || ac.signal.aborted) return
            const exe = found.launch
            mkdirSync(work, { recursive: true })
            const settings = readIdeasSettings()
            const dec = store.loadDecisions()
            const deps: IdeasDeps = {
                now: Date.now,
                settings,
                decisions: dec.ok ? dec.recs : [],
                gather: () => realGather(Date.now(), settings),
                runAgent: (c, stage) =>
                    agent.runAgent(exe, {
                        ...c,
                        model: settings.model,
                        cwd: work,
                        timeoutMs: timeoutFor(stage),
                        signal: ac.signal,
                        lowPriority
                    }),
                onStage: (s) => {
                    run.stage = s
                    broadcast()
                }
            }
            const report = await runIdeas(deps, ac.signal)
            if (ac.signal.aborted) return
            report.id = store.nextReportId(report.finishedAt)
            store.writeReport(report)
            store.recordFinished(report.finishedAt)
        } catch (err) {
            if (!(err instanceof IdeasCancelled)) {
                // Name only: a message could carry text from the run.
                console.error("[ideas] run failed:", (err as Error)?.name ?? "error")
            }
        } finally {
            // Children were killed by runAgent's abort path; Windows may hold the
            // cwd for a moment after taskkill, hence the retries.
            await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {})
            store.releaseLock()
            if (current === run) current = null
            broadcast()
        }
    })()
    broadcast()
    return { ok: true }
}

/**
 * `ideas:generate`: the user's click. If claude has not been looked up yet,
 * look it up first so the answer is `claude-missing` / `claude-unsupported`
 * rather than a run that silently does nothing. A second click while the lookup is in flight shares
 * the lookup and the `current` check in startRun then answers `running`.
 */
export async function generate(): Promise<GenerateResult> {
    if (current !== null) return { ok: false, reason: "running" }
    // resolveClaudeCached never rejects: a throwing lookup reads as missing.
    if (claude === undefined) await resolveClaudeCached()
    return startRun("manual")
}

/** `ideas:decisions`: readable=false when decisions.json exists but cannot be read. */
export function decisions(): { readable: boolean; records: DecisionRec[] } {
    const d = store.loadDecisions()
    return d.ok ? { readable: true, records: d.recs } : { readable: false, records: [] }
}

/**
 * Cancel the run in flight, if any. Its claude processes are killed by
 * runAgent's abort path (an async `taskkill`). `sync` is for app teardown: the
 * trees are reaped synchronously first, because the process exits before an
 * async kill would finish.
 */
export function cancelRun(opts: { sync?: boolean } = {}): void {
    if (opts.sync) agent.killAllSync()
    current?.ac.abort()
}

/** True when the usage log is at least AUTO_MIN_LOG_AGE_MS old, or the user has pressed Generate once. */
function autoReleased(now: number): boolean {
    if (store.hasManualGenerated()) return true
    const first = oldestUsageAt(readUsage(now))
    return first !== undefined && now - first >= AUTO_MIN_LOG_AGE_MS
}

/**
 * Arm the automatic run: when the feature is on, the last run finished more
 * than 20 hours ago, and the usage log is at least 3 days old (or the user has
 * pressed Generate once), start one 3 minutes from now. Re-checked when the
 * timer fires, since the user may have turned it off or run one by hand.
 */
export function scheduleAuto(): void {
    const due = (): boolean => {
        if (!readIdeasSettings().enabled) return false
        if (!autoReleased(Date.now())) return false
        const last = store.lastFinishedAt()
        return last === undefined || Date.now() - last > AUTO_AFTER_MS
    }
    if (autoTimer || !due()) return
    autoTimer = setTimeout(() => {
        autoTimer = null
        if (due()) startRun("auto")
    }, AUTO_DELAY_MS)
    autoTimer.unref?.()
}

// ---------------------------------------------------------------------------
// Decisions and IPC validation

const DECISIONS: readonly Decision[] = ["accepted", "later", "dismissed"]
const REASON_MAX = 500
const TITLE_MAX = 200

/**
 * Record a decision on an idea in a report. The idea must exist in that
 * report, and the stored title is the report's, not the caller's: decision
 * titles are fed back into agent prompts, so they must be text the pipeline
 * produced. Throws when the idea is unknown or decisions.json is unreadable.
 */
export function decide(rec: Omit<DecisionRec, "at">): void {
    const report = store.getReport(rec.reportId)
    const idea = report?.finalists.find((f) => f.id === rec.ideaId) ?? report?.dropped.find((d) => d.id === rec.ideaId)
    if (!idea) throw new Error("no such idea in that report")
    const out: DecisionRec = { ideaId: rec.ideaId, reportId: rec.reportId, title: idea.title, decision: rec.decision, at: Date.now() }
    if (rec.reason) out.reason = rec.reason
    store.saveDecision(out)
    broadcast()
}

/** Mark a report read. */
export function markRead(id: string): void {
    if (store.markRead(id)) broadcast()
}

/**
 * Shape-check an `ideas:decide` payload. This is an input-shape check, not a
 * security boundary: the renderer already has the app. Anything not exactly
 * the expected shape is refused.
 */
export function parseDecidePayload(p: unknown): Omit<DecisionRec, "at"> | null {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null
    const r = p as Record<string, unknown>
    if (!store.isIdeaId(r.ideaId) || !store.isReportId(r.reportId)) return null
    if (typeof r.title !== "string" || r.title.length > TITLE_MAX) return null
    if (!DECISIONS.includes(r.decision as Decision)) return null
    if (r.reason !== undefined && (typeof r.reason !== "string" || r.reason.length > REASON_MAX)) return null
    return {
        ideaId: r.ideaId,
        reportId: r.reportId,
        title: r.title,
        decision: r.decision as Decision,
        ...(r.reason ? { reason: r.reason as string } : {})
    }
}

/** `ideas:decide`: false for a malformed payload, an unknown idea, or a failed write. */
export function decideIpc(p: unknown): boolean {
    const rec = parseDecidePayload(p)
    if (!rec) return false
    try {
        decide(rec)
        return true
    } catch {
        return false
    }
}

/** `ideas:markRead`: false for a malformed id or an unknown report. */
export function markReadIpc(id: unknown): boolean {
    if (!store.isReportId(id)) return false
    const ok = store.markRead(id)
    if (ok) broadcast()
    return ok
}

/** Test-only: forget the cached claude lookup and any run state. */
export function resetIdeasForTest(): void {
    claude = undefined
    claudeResolving = null
    current = null
    if (autoTimer) clearTimeout(autoTimer)
    autoTimer = null
}
