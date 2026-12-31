/**
 * How a SET of sessions is summarised: the deck strip's count, Mission's
 * headline sentence and the deck bar's wants-you number.
 *
 * One frame used to give four verdicts for one blocked session (ux 2026-12-30
 * #1): the tile chip said NEEDS YOU, the strip said "3 waiting for you", the
 * sentence said "three possibly waiting on you" and the bar said "3 want you" -
 * three sources, two levels of certainty. All three now go through
 * `summarizeSessions`, which buckets each session by `tallySession`
 * (tileState.ts): `want` when the session nags, its verdict otherwise. The bar
 * is `wantTotal` of the same buckets, so the numbers cannot disagree.
 *
 * Pure and store-free; pinned by tests/sessionSummary.test.ts.
 */
import type { SessionTally, Verdict } from "./tileState"

/**
 * The words a single session's state is said in, on every surface that says
 * it in words: the strip, the sentence, `StatusFlag` (through `blockedWord`)
 * and the board card. The Mission chip says the same states in capitals.
 */
export const VERDICT_WORD = {
    "needs-you": "needs you",
    stalled: "stalled",
    waiting: "waiting for you",
    working: "working",
    "not-running": "not running"
} as const satisfies Partial<Record<Verdict, string>>

export interface SummaryItem {
    tally: SessionTally
    project: string
    /** For a hand-back: the agent declared it over its hook (otherwise DevDeck inferred it from silence). */
    declared: boolean
}

export interface SessionSummary {
    needsYou: SummaryItem[]
    stalled: SummaryItem[]
    waiting: SummaryItem[]
    /** A question or hand-back you have already looked at: still true, no longer counted as wanting you. */
    seen: SummaryItem[]
    working: SummaryItem[]
    idle: SummaryItem[]
}

/**
 * Bucket every session once. `not-running` sessions are dropped: nothing in
 * them is doing or wanting anything, which is the "N running" rule.
 */
export function summarizeSessions(items: SummaryItem[]): SessionSummary {
    const out: SessionSummary = { needsYou: [], stalled: [], waiting: [], seen: [], working: [], idle: [] }
    for (const it of items) {
        const { verdict, want } = it.tally
        if (verdict === "not-running") continue
        if (want === "attention") out.needsYou.push(it)
        else if (want === "stalled") out.stalled.push(it)
        else if (want === "waiting") out.waiting.push(it)
        else if (verdict === "needs-you" || verdict === "waiting") out.seen.push(it)
        else if (verdict === "working") out.working.push(it)
        else out.idle.push(it)
    }
    return out
}

/** How many sessions want you - the deck bar's number for the same set. */
export function wantTotal(s: SessionSummary): number {
    return s.needsYou.length + s.stalled.length + s.waiting.length
}

/**
 * The deck strip's count: "1 needs you · 1 stalled · 1 waiting for you · 1 working".
 *
 * Only the states that ask for a look, in the tile's own words and the follow
 * order. A seen hand-back is left out, as the bar leaves it out; its key still
 * shows the hollow diamond. A seen QUESTION is not: its tile still says NEEDS
 * YOU with a live Approve, so "1 needs you" over two NEEDS YOU cards was a
 * count of a different thing under the same word. It is counted with the
 * questions and named: "2 need you (1 seen)" - the parenthesis is exactly
 * what the bar's wants-you number leaves out. "" when nothing is happening.
 */
export function summaryLine(s: SessionSummary): string {
    const parts: string[] = []
    const seenAsks = s.seen.filter((it) => it.tally.verdict === "needs-you").length
    const asks = s.needsYou.length + seenAsks
    if (asks) parts.push(`${asks} ${asks === 1 ? "needs" : "need"} you${seenAsks ? ` (${seenAsks} seen)` : ""}`)
    if (s.stalled.length) parts.push(`${s.stalled.length} ${VERDICT_WORD.stalled}`)
    if (s.waiting.length) parts.push(`${s.waiting.length} ${VERDICT_WORD.waiting}`)
    if (s.working.length) parts.push(`${s.working.length} ${VERDICT_WORD.working}`)
    return parts.join(" · ")
}
