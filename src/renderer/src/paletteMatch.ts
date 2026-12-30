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
export type MatchTier = 0 | 1 | 2 | 3 | 4 | 5

/** The text IS the query (case-insensitive, trimmed). */
export const TIER_EXACT = 0
/** The text starts with the query: `Reopen` -> "Reopen the last closed session". */
export const TIER_PREFIX = 1
/** Every query word begins a word of the text, in order: `last closed`, `go term`. */
export const TIER_WORD_START = 2
/** The query appears contiguously somewhere: `pen th` in "Reopen the...". */
export const TIER_SUBSTRING = 3
/**
 * The query is one word's consonant skeleton, from its first letter: `stg` ->
 * "Settings". Below substring, but above a scatter: anchored and confined to
 * one word, it is evidence the user meant that word, so Settings rows keep it
 * where they drop scattered letters (`rankSettingRows`).
 */
export const TIER_SKELETON = 4
/** The query's characters appear in order, scattered. */
export const TIER_SUBSEQUENCE = 5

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
 * The query read as word starts: each typed run is the start of a word of `t`,
 * in order - `tfs` -> "Terminal font size" (one letter per word), `gte` ->
 * "Go to Terminal" (g, t, then "te"). An acronym is exempt from the character
 * span cap, but not from a word one: between two runs at most
 * `MAX_SKIPPED_INITIALS` words may be stepped over. Without it `bap` hit
 * "Live board - every terminal across projects" (b, then a and p four words
 * on), the same strewn-letter match the character cap exists to refuse.
 *
 * A run may be longer than one letter so the tight span for short queries
 * (`maxSubsequenceSpan`) does not cost the abbreviations people type: `gte`
 * spans 7 characters of "Go to Terminal" but is three word starts.
 */
function isInitials(t: string, q: string): boolean {
    if (!PLAIN_WORD.test(q)) return false
    const ws = words(t).map((w) => [...w])
    const chars = [...q]
    // Depth-first over (query position, word to try): the inputs are a
    // palette title and a few typed letters, so the search stays tiny.
    const from = (qi: number, prev: number): boolean => {
        if (qi === chars.length) return true
        const last = prev < 0 ? ws.length - 1 : Math.min(ws.length - 1, prev + 1 + MAX_SKIPPED_INITIALS)
        for (let j = prev + 1; j <= last; j++) {
            const w = ws[j]
            // Every length of run this word can take, longest last.
            for (let k = 0; k < w.length && qi + k < chars.length && w[k] === chars[qi + k]; k++) {
                if (from(qi + k + 1, j)) return true
            }
        }
        return false
    }
    return from(0, -1)
}

/**
 * The query read as one word's consonant skeleton: it starts a word of `t`
 * and the rest of it, all consonants, appears in order inside that same word
 * - `stg` -> "Settings", `sc` -> "Shortcuts", `tmnl` -> "Terminal", `cmpr` ->
 * "composer". Vowel-dropped abbreviations of a long word overrun the short
 * span cap (`stg` spans 6 of "settings" against 5), and `isInitials` cannot
 * reach them because the letters are mid-word.
 *
 * Both conditions are what keep the scatter out: anchored at a word start and
 * confined to one word, `mcp` cannot assemble itself from "prompt composer";
 * and a vowel after the first letter means the user is typing a word, not
 * skeletonising one, so `aek`, `git`, `pane` and `port` stay under the cap.
 */
function isSkeleton(t: string, q: string): boolean {
    const chars = [...q]
    if (chars.length < 2 || !/^\p{L}+$/u.test(q) || /[aeiou]/.test(chars.slice(1).join(""))) return false
    return words(t).some((w) => {
        const wc = [...w]
        if (wc[0] !== chars[0]) return false
        let i = 1
        for (const c of chars.slice(1)) {
            while (i < wc.length && wc[i] !== c) i++
            if (i === wc.length) return false
            i++
        }
        return true
    })
}

/**
 * Words an acronym may step over between two typed initials: `rtlcs` and `tfs`
 * skip none, `gt` -> "Go to Terminal" skips one ("to").
 */
export const MAX_SKIPPED_INITIALS = 1

/**
 * Queries this short or shorter get the tight span below. Three or four
 * letters are almost always a word being typed, not an abbreviation, and an
 * abbreviation of that length is an acronym, which `isInitials` judges on its
 * own terms.
 */
export const SHORT_QUERY = 4

/**
 * The widest window (last matched index minus first) a scattered match may
 * span.
 *
 * Short queries (up to `SHORT_QUERY` characters) get their length plus two:
 * one or two stray letters, a typo's worth. At three per typed character,
 * `git` (span 11) found g..i..t in "Go to Editor" and "Jump to the agent
 * waiting longest", which listed above every row that said Git, and `pane`
 * reached a project whose path held p..a..n..e (ux 2027-01-05 #6). Longer
 * queries keep three per character plus two, which keeps `reopen` ->
 * "Reopen the..." while refusing letters strewn across a sentence. `gtt` ->
 * "Go to Terminal" no longer fits the short span; it is an acronym, and
 * `isInitials` still finds it.
 */
export function maxSubsequenceSpan(q: string): number {
    const n = [...q].length
    return n <= SHORT_QUERY ? n + 2 : n * 3 + 2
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
    if (isSkeleton(t, query)) return TIER_SKELETON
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

/**
 * The tier for a row whose text is a NAME followed by a filesystem PATH (a
 * palette project row). The name is matched like any title; the path only
 * contiguously (exact, prefix, word-start, substring), never by skeleton or
 * scatter. A path is a long run of
 * letters nobody reads, so any short query scatters through it: `pane`
 * listed the project `ux5-plain` above "Zoom the focused pane" from the
 * letters of its folder names (ux 2027-01-05 #6). Typing part of a folder
 * name still finds the project.
 */
export function namePathTier(name: string, path: string, q: string): MatchTier | null {
    const byName = matchTier(name, q)
    const byPath = matchTier(path, q)
    const pathTier = byPath === null || byPath >= TIER_SKELETON ? null : byPath
    if (byName === null) return pathTier
    if (pathTier === null) return byName
    return Math.min(byName, pathTier) as MatchTier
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
 * even though "Terminal font family" starts with it. `tierOf` overrides how a
 * row is scored (project rows use `namePathTier`); by default it is `matchTier`
 * over `hay`.
 */
export function bestRowIndexDeferring<T>(
    rows: readonly T[],
    q: string,
    hay: (r: T) => string,
    deferred: (r: T) => boolean,
    tierOf: (r: T) => MatchTier | null = (r) => matchTier(hay(r), q)
): number {
    let main = -1
    let mainTier = Infinity
    let tail = -1
    let tailTier = Infinity
    rows.forEach((r, i) => {
        const tier = tierOf(r)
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
