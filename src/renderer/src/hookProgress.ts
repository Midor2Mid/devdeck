/**
 * What a HOOKED pane has said about its own run — the record the Board and the
 * pipeline runner read instead of the quiet heuristic.
 *
 * Why a second record beside `declared`. `store.declared` is the provenance of
 * `agentStatus` and is dropped the moment an inferred write lands (the
 * invariant in `setStatus`): a declared `working` is gone at the agent's next
 * byte, and a declared `waiting` goes the moment the user types. That is right
 * for the status axis, and useless for "this card's agent is still working,
 * whatever the terminal looks like" — the claim the Board needs. So this record
 * keeps the LAST thing the agent stated, untouched by inference, and the
 * readers below decide when it is still worth showing.
 *
 * "Hooked" means DevDeck has received at least one attributed hook for the pane
 * this run (a `SessionStart` fact, a declaration, a sub-agent event). Only then
 * does a card wait for a declared `Stop` instead of the quiet timer: a pane that
 * never hooked keeps today's guess-based behaviour, exactly.
 *
 * Pure and store-free, so every rule is a node test (tests/hookProgress.test.ts).
 */
import type { DeclaredSignal, HookFact } from "../../shared/attention"
import type { DeckKeyStatus } from "./deck"
import { saidTip } from "./declaredSignal"

export interface HookedPane {
    /**
     * The listener run this pane hooked under (`settings.listenerEpoch`). Every
     * listener start mints a new hook secret, so a pane hooked under an older
     * run can no longer be heard: its credential is dead and its hooks still
     * point at the old port. Readers treat such a record as un-hooked rather
     * than wait for a Stop that cannot arrive (round 4 review I1).
     */
    epoch: number
    /** The last STATE the agent declared, kept off the status axis. */
    last?: DeclaredSignal
    /**
     * Declared `Stop` events received this run. A counter rather than a
     * timestamp so a pipeline step can say "a Stop arrived after I sent the
     * prompt" without comparing main's clock to the renderer's.
     */
    stops: number
    /** Sub-agents the CLI said started and has not yet said stopped. */
    subagents: string[]
}

/** A hooked pipeline step with no Stop ends after this much unbroken quiet. */
export const HOOKED_QUIET_FALLBACK_MS = 10 * 60_000

/** More than this many open sub-agents is a lost stop, not a real fan-out. */
export const MAX_TRACKED_SUBAGENTS = 64

const fresh = (epoch: number): HookedPane => ({ epoch, stops: 0, subagents: [] })

/** A record from an older listener run describes a run that can no longer report. */
const current = (prev: HookedPane | undefined, epoch: number): HookedPane | undefined =>
    prev && prev.epoch === epoch ? prev : undefined

/**
 * Only a PROVEN hook counts here (`matchedBy: "session-token"`): one sent with
 * the pane's own credential. A hook on the shared MCP token is addressed by
 * whatever session it names, so any agent pane could send one for any other
 * (security review S1); it may paint a status, but it never makes a pane
 * hooked, never counts a Stop, never files a card.
 */
export function proven(matchedBy: DeclaredSignal["matchedBy"]): boolean {
    return matchedBy === "session-token"
}

/** Fold one declaration into the pane's record. Callers pass proven signals only. */
export function applyDeclared(prev: HookedPane | undefined, s: DeclaredSignal, epoch: number): HookedPane {
    const h = current(prev, epoch) ?? fresh(epoch)
    return { ...h, last: s, stops: s.event === "Stop" ? h.stops + 1 : h.stops }
}

/**
 * Fold one fact into the pane's record.
 *
 * A start without an id gets a synthetic one; a stop without an id closes the
 * oldest synthetic entry (or, failing that, the oldest). Ids dedupe the case
 * where the same hook is wired twice — DevDeck's `--settings` file and a
 * hand-written project hook both fire — so one sub-agent is never counted as two.
 */
export function applyFact(prev: HookedPane | undefined, f: HookFact, epoch: number): HookedPane {
    const was = current(prev, epoch)
    const h = was ?? fresh(epoch)
    if (f.kind === "subagent-start") {
        const id = f.subagentId ?? `#${f.at}:${h.subagents.length}`
        if (h.subagents.includes(id)) return h
        return { ...h, subagents: [...h.subagents, id].slice(-MAX_TRACKED_SUBAGENTS) }
    }
    if (f.kind === "subagent-stop") {
        let i = f.subagentId ? h.subagents.indexOf(f.subagentId) : h.subagents.findIndex((x) => x.startsWith("#"))
        if (i < 0 && !f.subagentId) i = h.subagents.length ? 0 : -1
        if (i < 0) return h
        return { ...h, subagents: h.subagents.filter((_, j) => j !== i) }
    }
    // session-start: proof of hooking, nothing to fold. A fresh session is a
    // fresh run, so sub-agents of a previous one are not carried into it.
    return was ? { ...h, subagents: [] } : h
}

/** What a card says about its hooked agent. */
export interface CardProgress {
    text: string
    tip: string
}

const STATE_WORDS: Record<DeclaredSignal["state"], string> = {
    working: "Agent says it's working",
    attention: "Agent says it's waiting on you",
    waiting: "Agent says it's done"
}

/**
 * The card's progress line, or null to leave the card to today's display.
 *
 * Null when the pane is not hooked, when its process is gone (`not-running`
 * outranks anything the agent last said, as in `declaredFor`), and when there
 * is nothing declared to show. The STATE half is also withheld once the user
 * has acted on the pane since the declaration (`actedSince`): an answered
 * question, an Esc that interrupted a turn (Claude sends no Stop for an
 * interrupt) — after an act the last statement may no longer be true, and the
 * card falls back to the guess rather than repeat it. The sub-agent count is a
 * tally of statements and survives an act.
 */
export function cardProgress(
    h: HookedPane | undefined,
    status: DeckKeyStatus | undefined,
    actedSince: boolean
): CardProgress | null {
    if (!h || status === "not-running") return null
    const parts: string[] = []
    const last = h.last && h.last.matchedBy !== "none" && !actedSince ? h.last : undefined
    if (last) parts.push(STATE_WORDS[last.state])
    const n = h.subagents.length
    if (n > 0) parts.push(`${n} sub-agent${n === 1 ? "" : "s"} running`)
    if (parts.length === 0) return null
    const tip = last
        ? saidTip(last)
        : "The agent reported its sub-agents itself, over the hook — DevDeck did not read it off the terminal."
    return { text: parts.join(" · "), tip }
}

/**
 * Is a pipeline step finished?
 *
 * Hooked: only when a declared `Stop` arrived after the step's prompt went in.
 * A pause is not an ending — a two-minute test run is silent — and the quiet
 * heuristic below is exactly the "pause read as finished" it replaces.
 * Un-hooked: unchanged — a stable quiet after observed work or a grace period.
 */
export function stepFinished(a: {
    hooked: boolean
    stopsNow: number
    stopsBefore: number
    status: string | undefined
    sawWork: boolean
    elapsed: number
    /** How long the session has read `waiting` without a break, ms. */
    quietMs: number
}): boolean {
    // The safety net: a hooked step still ends after a LONG unbroken quiet.
    // A Stop can fail to come - Claude sends none for an Esc interrupt, a hook
    // can be refused - and a pipeline that waits on it for ever is a hang
    // (security review S1, review M3). Ten minutes of silence is far past any
    // test run this was written for, and short enough not to be a hang.
    if (a.hooked) {
        return a.stopsNow > a.stopsBefore || (a.status === "waiting" && a.quietMs >= HOOKED_QUIET_FALLBACK_MS)
    }
    return a.status === "waiting" && (a.sawWork || a.elapsed > 4000) && a.elapsed > 1500
}
