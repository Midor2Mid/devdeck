/**
 * How well a palette row's text answers a query, as a small ordered tier.
 *
 * The palette used to have ONE answer: "the query's characters appear in order".
 * Under that rule `Reopen` matched "Live board - every terminal across projects,
 * approve or deny..." (r..e..o..p..e..n scattered over 60 characters) just as well
 * as "Reopen the last closed session", and because COMMANDS keep authored order
 * the Layout section's long title came first and Enter ran it (round-8 QA bug 2).
 *
 * A subsequence match is still a match - it is how `gtt` finds "Go to Terminal" -
 * but it is the weakest evidence the user meant this row, so it ranks last.
 * Lower is better; `null` is "not a match at all" and the row is filtered out.
 */
export type MatchTier = 0 | 1 | 2 | 3 | 4

/** The text IS the query (case-insensitive, trimmed). */
export const TIER_EXACT = 0
/** The text starts with the query: `Reopen` -> "Reopen the last closed session". */
export const TIER_PREFIX = 1
/** Every query word begins a word of the text, in order: `last closed`, `go term`. */
export const TIER_WORD_START = 2
/** The query appears contiguously somewhere: `pen th` in "Reopen the...". */
export const TIER_SUBSTRING = 3
/** The query's characters appear in order, scattered. */
export const TIER_SUBSEQUENCE = 4

/**
 * Words of `t`, split on anything that is not a letter, a combining mark or a
 * digit. Marks count as word characters so a decomposed accent (e + U+0301)
 * does not cut a word in two.
 */
function words(t: string): string[] {
    return t.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
}

/** A query word the word-start tier can judge: letters, marks and digits only. */
const PLAIN_WORD = /^[\p{L}\p{M}\p{N}]+$/u

/**
 * The query's characters in order within a window of the text no wider than
 * `maxSubsequenceSpan(q)`. Without the cap a 3-4 letter query found its letters
 * somewhere in any 70-character title, so `mcp` listed "Live board - every
 * terminal across projects..." and three more strangers above "Settings: MCP"
 * (ux 2027-01-01 #5). Every start of the first character is tried, because
 * the leftmost match is not always the tightest.
 */
function isSubsequence(t: string, q: string): boolean {
    const chars = [...q]
    if (!chars.length) return true
    const cap = maxSubsequenceSpan(q)
    for (let start = t.indexOf(chars[0]); start !== -1; start = t.indexOf(chars[0], start + 1)) {
        let i = start + 1
        let ok = true
        for (const c of chars.slice(1)) {
            i = t.indexOf(c, i)
            if (i === -1) return false
            if (i - start > cap) {
                ok = false
                break
            }
            i++
        }
        if (ok) return true
    }
    return false
}

/**
 * The query's characters in order among the text's word initials: `tfs` ->
 * "Terminal font size". An acronym is exempt from the character span cap, but
 * not from a word one: each typed initial may skip at most
 * `MAX_SKIPPED_INITIALS` words after the previous one. Without it `bap` hit
 * "Live board - every terminal across projects" (b, then a and p four words
 * on), the same strewn-letter match the character cap exists to refuse.
 */
function isInitials(t: string, q: string): boolean {
    if (!PLAIN_WORD.test(q)) return false
    const initials = words(t).map((w) => [...w][0])
    const chars = [...q]
    // Try every start: the first occurrence of the first initial is not always
    // the one with a tight run after it.
    for (let start = initials.indexOf(chars[0]); start !== -1; start = initials.indexOf(chars[0], start + 1)) {
        let prev = start
        let ok = true
        for (const c of chars.slice(1)) {
            const next = initials.indexOf(c, prev + 1)
            if (next === -1) return false
            if (next - prev - 1 > MAX_SKIPPED_INITIALS) {
                ok = false
                break
            }
            prev = next
        }
        if (ok) return true
    }
    return false
}

/**
 * Words an acronym may step over between two typed initials: `rtlcs` and `tfs`
 * skip none, `gt` -> "Go to Terminal" skips one ("to").
 */
export const MAX_SKIPPED_INITIALS = 1

/**
 * The widest window (last matched index minus first) a scattered match may
 * span: three characters per typed one, plus two. Keeps `gtt` -> "Go to
 * Terminal" (span 6) and `reopen` -> "Reopen the..." while refusing letters
 * strewn across a sentence.
 */
export function maxSubsequenceSpan(q: string): number {
    return [...q].length * 3 + 2
}

/**
 * Each space-separated query word is a prefix of a text word, consuming text
 * words left to right. A query word carrying punctuation (`.env`, `a&b`) is
 * not judged here: dropping its punctuation would match text that has none,
 * so it falls through to the substring and subsequence tiers, which keep
 * every typed character.
 */
function wordStarts(t: string, q: string): boolean {
    const qw = q.split(/\s+/).filter(Boolean)
    if (!qw.length || !qw.every((w) => PLAIN_WORD.test(w))) return false
    const tw = words(t)
    let j = 0
    for (const w of qw) {
        while (j < tw.length && !tw[j].startsWith(w)) j++
        if (j === tw.length) return false
        j++
    }
    return true
}

/** The tier `text` reaches for query `q`, or null when it does not match. An empty query matches everything at TIER_EXACT. */
export function matchTier(text: string, q: string): MatchTier | null {
    const query = q.trim().toLowerCase()
    if (!query) return TIER_EXACT
    const t = text.toLowerCase()
    if (t.trim() === query) return TIER_EXACT
    if (t.startsWith(query)) return TIER_PREFIX
    if (wordStarts(t, query)) return TIER_WORD_START
    if (t.includes(query)) return TIER_SUBSTRING
    // The subsequence test keeps the raw query (spaces included) so a typed
    // space still has to be a space somewhere in the text, as it always did.
    if (isSubsequence(t, q.toLowerCase()) || isInitials(t, query)) return TIER_SUBSEQUENCE
    return null
}

/**
 * Filter `rows` to the matches and order them by tier, keeping the incoming
 * order inside a tier (a stable sort). Used for COMMANDS only: sessions keep
 * `followRank` and projects keep pins-then-MRU whatever is typed, because those
 * orders are claims about attention and recency that a match score must not
 * overrule (see CommandPalette's header).
 */
export function rankByTier<T>(rows: readonly T[], q: string, hay: (r: T) => string): T[] {
    const scored: { r: T; tier: MatchTier; i: number }[] = []
    rows.forEach((r, i) => {
        const tier = matchTier(hay(r), q)
        if (tier !== null) scored.push({ r, tier, i })
    })
    scored.sort((a, b) => a.tier - b.tier || a.i - b.i)
    return scored.map((s) => s.r)
}

/** Keep the rows that match, in their incoming order. */
export function filterMatches<T>(rows: readonly T[], q: string, hay: (r: T) => string): T[] {
    return rows.filter((r) => matchTier(hay(r), q) !== null)
}

/**
 * Where the cursor should land for a non-empty query: the first row (in render
 * order) whose tier is the best any row reached. Sections are never reordered;
 * this only moves the cursor, so a project that matched by scattered letters
 * does not take Enter from a command whose title starts with what was typed.
 * Ties go to the earlier row, so a session that matches as well as a command
 * still gets the cursor first - attention order is preserved where it is a tie.
 */
export function bestRowIndex<T>(rows: readonly T[], q: string, hay: (r: T) => string): number {
    let best = -1
    let bestTier = Infinity
    rows.forEach((r, i) => {
        const tier = matchTier(hay(r), q)
        if (tier !== null && tier < bestTier) {
            bestTier = tier
            best = i
        }
    })
    return best < 0 ? 0 : best
}

/**
 * `bestRowIndex` for a list with a tail section that must not take the cursor
 * from the rows above it on an ordinary query (the palette's Settings rows).
 * A deferred row gets the cursor only when no other row matched better than
 * scattered letters and it matched strictly better than they did - so `font`
 * lands on "Terminal font family", while `term` stays on "Go to Terminal"
 * even though "Terminal font family" starts with it.
 */
export function bestRowIndexDeferring<T>(
    rows: readonly T[],
    q: string,
    hay: (r: T) => string,
    deferred: (r: T) => boolean
): number {
    let main = -1
    let mainTier = Infinity
    let tail = -1
    let tailTier = Infinity
    rows.forEach((r, i) => {
        const tier = matchTier(hay(r), q)
        if (tier === null) return
        if (deferred(r)) {
            if (tier < tailTier) {
                tailTier = tier
                tail = i
            }
        } else if (tier < mainTier) {
            mainTier = tier
            main = i
        }
    })
    if (main >= 0 && mainTier <= TIER_SUBSTRING) return main
    if (tail >= 0 && tailTier < mainTier) return tail
    return main >= 0 ? main : 0
}
