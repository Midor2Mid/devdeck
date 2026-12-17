/**
 * Mission's headline: one plain sentence about every running agent, in place of
 * the old "AGENTS · 3 running · 1 need attention" counter.
 *
 * HONESTY RULE. A session's hand-over state ("waiting on you") is either
 * DECLARED - the agent said so over its hook, see declaredSignal.ts - or
 * GUESSED by DevDeck from the terminal's bytes. A declared state is stated as a
 * fact; a guessed one says "possibly". A wait you have already looked at is
 * still a wait, so it reads "waiting (seen)" - never "idle". Provenance is
 * shown for the hand-over states only, which is the scope declaredSignal.ts already settled: a
 * declared `working` holds nothing in the store, and "working" read off live
 * output is an observation, not a guess about intent.
 *
 * Pure and store-free, so the grammar is pinned by tests/missionSentence.test.ts.
 */

export type SentenceState = "working" | "waiting" | "seen" | "idle"

export interface SentenceAgent {
    project: string
    state: SentenceState
    /** For `waiting` only: true when the agent declared it, false when DevDeck inferred it. */
    declared: boolean
}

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
    /** The rest of the clause after the count (and after "agent(s)" on the first clause). */
    tail: () => string
}

/**
 * The sentence. Clause order follows the example the roadmap set: working
 * first, then who is waiting on you (stated, then guessed), then idle.
 * Only the first clause names the noun - "Two agents working, one idle".
 */
export function missionSentence(agents: SentenceAgent[]): string {
    if (agents.length === 0) return "No agents running"
    const working = agents.filter((a) => a.state === "working")
    const said = agents.filter((a) => a.state === "waiting" && a.declared)
    const guessed = agents.filter((a) => a.state === "waiting" && !a.declared)
    const seen = agents.filter((a) => a.state === "seen")
    const idle = agents.filter((a) => a.state === "idle")

    const where = (list: SentenceAgent[]): string => {
        const p = projectList(list.map((a) => a.project))
        return p ? ` in ${p}` : ""
    }
    const all: Clause[] = [
        { n: working.length, tail: () => "working" },
        { n: said.length, tail: () => `waiting on you${where(said)}` },
        { n: guessed.length, tail: () => `possibly waiting on you${where(guessed)}` },
        { n: seen.length, tail: () => "waiting (seen)" },
        { n: idle.length, tail: () => "idle" }
    ]
    const clauses = all.filter((c) => c.n > 0)

    const parts = clauses.map((c, i) => {
        const count = countWord(c.n)
        const lead =
            i === 0 ? count.charAt(0).toUpperCase() + count.slice(1) + (c.n === 1 ? " agent" : " agents") : count
        return `${lead} ${c.tail()}`
    })
    return parts.join(", ")
}

/**
 * The headline's tooltip: what "possibly" means, only when the sentence uses
 * it. Every line ends in a full stop because the tooltip layer collapses
 * newlines - without one, two lines run together as one sentence.
 */
export function missionSentenceTip(agents: SentenceAgent[]): string | undefined {
    const guessed = agents.some((a) => a.state === "waiting" && !a.declared)
    const said = agents.some((a) => a.state === "waiting" && a.declared)
    if (!guessed && !said) return undefined
    const lines: string[] = []
    if (said) lines.push("\"Waiting on you\" means the agent said so itself, over its hook.")
    if (guessed) lines.push("\"Possibly\" is DevDeck's reading of the terminal - the agent didn't say so.")
    return lines.join("\n")
}
