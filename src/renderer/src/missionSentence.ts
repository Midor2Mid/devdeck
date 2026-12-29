/**
 * Mission's headline: one plain sentence about every running agent, in place of
 * the old "AGENTS · 3 running · 1 need attention" counter.
 *
 * Built from `summarizeSessions` (sessionSummary.ts), the same buckets the deck
 * strip and the deck bar count, and in the same order and words: needs you →
 * stalled → waiting for you → working. It used to classify on its own and call
 * every undeclared want "possibly waiting on you", which included a bell with a
 * parsed menu that the tile beside it stated as certain.
 *
 * HONESTY RULE. "Possibly" is kept for the one want DevDeck infers from
 * silence: an undeclared hand-back. A question (a bell, a parsed prompt) is the
 * agent asking and is stated as a fact; a stall is DevDeck's own record that
 * something is waiting on the session, also a fact. A wait you have already
 * looked at is still a wait, so it reads "(seen)" - never "idle".
 *
 * Pure and store-free, so the grammar is pinned by tests/missionSentence.test.ts.
 */
import type { SessionSummary, SummaryItem } from "./sessionSummary"

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]

/** "one" … "ten", then digits. */
export function countWord(n: number): string {
    return n >= 0 && n < WORDS.length ? WORDS[n] : String(n)
}

/** "api", "api and web", "api, web and 2 other projects". Distinct, first-seen order. */
export function projectList(names: string[]): string {
    const uniq = [...new Set(names.filter(Boolean))]
    if (uniq.length <= 1) return uniq[0] ?? ""
    if (uniq.length === 2) return `${uniq[0]} and ${uniq[1]}`
    const rest = uniq.length - 2
    return `${uniq[0]}, ${uniq[1]} and ${rest === 1 ? uniq[2] : `${rest} other projects`}`
}

interface Clause {
    n: number
    /** The verb for one agent and for several: "needs" / "need". */
    one: string
    many: string
}

/**
 * The sentence. Only the first clause names the noun - "Two agents need you in
 * api, one working".
 */
export function missionSentence(s: SessionSummary): string {
    const total = s.needsYou.length + s.stalled.length + s.waiting.length + s.seen.length + s.working.length + s.idle.length
    if (total === 0) return "No agents running"
    const where = (list: SummaryItem[]): string => {
        const p = projectList(list.map((a) => a.project))
        return p ? ` in ${p}` : ""
    }
    const said = s.waiting.filter((a) => a.declared)
    const guessed = s.waiting.filter((a) => !a.declared)
    const seenAsk = s.seen.filter((a) => a.tally.verdict === "needs-you")
    const seenWait = s.seen.filter((a) => a.tally.verdict !== "needs-you")
    const all: Clause[] = [
        { n: s.needsYou.length, one: `needs you${where(s.needsYou)}`, many: `need you${where(s.needsYou)}` },
        { n: s.stalled.length, one: `stalled${where(s.stalled)}`, many: `stalled${where(s.stalled)}` },
        { n: said.length, one: `waiting for you${where(said)}`, many: `waiting for you${where(said)}` },
        {
            n: guessed.length,
            one: `possibly waiting for you${where(guessed)}`,
            many: `possibly waiting for you${where(guessed)}`
        },
        { n: seenAsk.length, one: "needs you (seen)", many: "need you (seen)" },
        { n: seenWait.length, one: "waiting (seen)", many: "waiting (seen)" },
        { n: s.working.length, one: "working", many: "working" },
        { n: s.idle.length, one: "idle", many: "idle" }
    ]
    const clauses = all.filter((c) => c.n > 0)

    const parts = clauses.map((c, i) => {
        const count = countWord(c.n)
        const lead =
            i === 0 ? count.charAt(0).toUpperCase() + count.slice(1) + (c.n === 1 ? " agent" : " agents") : count
        return `${lead} ${c.n === 1 ? c.one : c.many}`
    })
    return parts.join(", ")
}

/**
 * The headline's tooltip: what "possibly" means, only when the sentence uses
 * it. Every line ends in a full stop because the tooltip layer collapses
 * newlines - without one, two lines run together as one sentence.
 */
export function missionSentenceTip(s: SessionSummary): string | undefined {
    const guessed = s.waiting.some((a) => !a.declared)
    const said = s.waiting.some((a) => a.declared)
    if (!guessed && !said) return undefined
    const lines: string[] = []
    if (said) lines.push("\"Waiting for you\" means the agent said so itself, over its hook.")
    if (guessed) lines.push("\"Possibly\" is DevDeck's reading of a quiet terminal - the agent didn't say so.")
    return lines.join("\n")
}
