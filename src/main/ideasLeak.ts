/**
 * Stage 3 guard of the Ideas report: a deterministic leak check over the briefs
 * the agents write, for client or project names, path segments, and the user's
 * own name or email. No model is involved: the check is a plain string match,
 * so its result is the same every time.
 *
 * The run redacts and continues (`redactLeaks`); it does not stop. It used to
 * stop, fail-closed, and a live run on 2026-12-15 showed every real run
 * stopping: Claude project folder names include ordinary words ("task",
 * "queue", "tools", "repo") that any brief uses. The user chose redaction, which
 * gives the same protection: the matched text never reaches a later agent.
 *
 * Matching rules:
 * - case-insensitive, and a term must sit between non-alphanumeric characters
 *   (or the string ends) on both sides, so "cart" does not match "cartography"
 * - a phrase term ("lau choy seng", "lau-choy-seng") matches any run of
 *   whitespace, "-" or "_" between its words
 * - a term containing "@" (the email) is matched as a plain substring
 */

/**
 * Words too common to identify a client. A term equal to one of these is never
 * checked. The first 20 come from the spec; the rest are path words that show up
 * in project folders on every machine.
 */
const GENERIC = new Set([
    "app", "apps", "web", "api", "server", "client", "frontend", "backend", "src",
    "test", "tests", "demo", "docs", "main", "temp", "project", "projects", "users",
    "admin", "personal",
    "products", "work", "repos", "source", "code", "dev", "git", "github", "desktop",
    "documents", "downloads", "onedrive", "workspace", "clients",
    // The redaction placeholder's own word: a folder named "name" would match
    // every "[name]" redactLeaks writes, and drop every redacted observation.
    "name"
])

/** This app's own name is never a leak: briefs are expected to mention it. */
const ALWAYS_ALLOWED = new Set(["devdeck"])

/** Separators a phrase may use between its words. */
const SEPARATOR = /[\s_-]+/

/**
 * Word boundaries inside a camelCase or PascalCase token: lower→Upper ("LauChoy")
 * and letter→digit ("Client2"). Lookarounds keep the split points in place.
 */
const CAMEL_BOUNDARY = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})/u

/** Lowercase and trim a candidate; the empty string means "nothing to check". */
function norm(s: string): string {
    return s.trim().toLowerCase()
}

/**
 * Whether a normalized term is specific enough to check. Length is measured on
 * the whole term, so a phrase is kept on its combined length.
 */
function keepTerm(term: string): boolean {
    if (term.length < 4 || GENERIC.has(term) || ALWAYS_ALLOWED.has(term)) return false
    // "---" or "_ _" would compile to an empty pattern that matches everywhere.
    return /[\p{L}\p{N}]/u.test(term)
}

/** Escape regex metacharacters so a folder named "c++ tool" is matched literally. */
function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Compile one normalized term. Returns null when the term has no words to match.
 * Each word is escaped on its own and the words are joined with a separator
 * class, so the phrase matches across "-", "_" and any run of whitespace.
 */
function termPattern(term: string): RegExp | null {
    const words = term.split(SEPARATOR).filter(Boolean).map(escapeRegex)
    if (words.length === 0) return null
    const body = words.join("[\\s_-]+")
    // \p{L}/\p{N} rather than [a-z0-9] so non-ASCII names are bounded correctly.
    if (term.includes("@")) return new RegExp(body, "iu")
    return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu")
}

/**
 * Build the leak-check terms from what DevDeck knows about the user's work.
 * Project paths are split on both "/" and "\\", so every segment is a term, and
 * the last segment is among them as a whole. The user's name is added as the
 * full name and as each word, because a brief that says only "Raymond" still
 * identifies them. Terms are lowercased, deduped, and filtered by keepTerm;
 * the email is kept as given (lowercased) because it is matched as a substring.
 *
 * @param input.projects  registered projects; name and path both contribute
 * @param input.folders   folder tokens and phrases from the gather step
 * @param input.userName  the user's name, if known
 * @param input.email     the user's email, if known
 * @returns the terms to pass to `findLeaks`
 */
export function buildTerms(input: {
    projects: { name: string; path: string }[]
    folders: string[]
    userName?: string
    email?: string
}): string[] {
    const out = new Set<string>()
    const add = (s: string): void => {
        const t = norm(s)
        if (keepTerm(t)) out.add(t)
        // A camelCase folder ("LauChoySeng") is usually written as words in a brief
        // ("Lau Choy-Seng"), so the split phrase is a term too. Splitting runs on the
        // original case, before norm lowercases it.
        const parts = s.trim().split(CAMEL_BOUNDARY)
        if (parts.length > 1) {
            const phrase = norm(parts.join(" "))
            if (keepTerm(phrase)) out.add(phrase)
        }
    }
    for (const p of input.projects) {
        add(p.name)
        for (const seg of p.path.split(/[\\/]+/)) add(seg)
    }
    for (const f of input.folders) add(f)
    if (input.userName) {
        add(input.userName)
        for (const w of input.userName.split(SEPARATOR)) add(w)
    }
    // Only a real address is kept: a value without "@" would be matched as a bare
    // substring, which is a different (and much looser) rule than the one for emails.
    const email = norm(input.email ?? "")
    if (email.includes("@")) out.add(email)
    return [...out]
}

/**
 * Fold a string into the form both sides are compared in: compatibility forms
 * collapsed (fullwidth "Ａｃｍｅ" -> "Acme"), invisible format characters removed
 * (a zero-width space inside a name must not split it), accents stripped
 * ("Lumière" -> "lumiere", composed or decomposed alike), lowercased.
 */
function fold(s: string): string {
    return s
        .normalize("NFKC")
        .replace(/\p{Cf}/gu, "")
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
}

/**
 * The ASCII view of folded text: every character that is not [a-z0-9] becomes a
 * space, one for one so positions still line up with the folded text. This is
 * how Claude Code names its project folders, so a term decoded from a folder
 * ("lumi" out of "caf--lumi-re" for "café-lumière") is found in a brief that
 * spells the name properly.
 */
function asciiView(folded: string): string {
    return folded.replace(/[^a-z0-9]/g, " ")
}

/**
 * The text as Claude Code would encode it into a folder name, accents NOT
 * stripped first: "Café Lumière" -> "caf  lumi re". A term decoded from such a
 * folder ("lumi") only lines up with this view. Positions are approximate
 * (used for ordering only).
 */
function encodedView(text: string): string {
    return text.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, " ")
}

/** A squashed term must be at least this long to be matched across word gaps. */
const SQUASH_MIN = 6
/** The most adjacent words joined when looking for a squashed term. */
const SQUASH_WORDS = 4

/**
 * Every run of 1..SQUASH_WORDS adjacent ASCII words in the text, joined with no
 * separator, with the position of its first word. A client folder "AcmeCorp" is
 * one token ("acmecorp") once lowercased, and a brief writes "Acme Corp",
 * "Acme-Corp" or "Acme.Corp"; a phrase term "lau choy seng" is written
 * "LauChoySeng". Comparing squashed forms catches all of them.
 */
function squashedRuns(ascii: string): Map<string, number> {
    const words: { w: string; at: number }[] = []
    for (const m of ascii.matchAll(/[a-z0-9]+/g)) words.push({ w: m[0], at: m.index ?? 0 })
    const out = new Map<string, number>()
    for (let i = 0; i < words.length; i++) {
        let joined = ""
        for (let k = i; k < Math.min(words.length, i + SQUASH_WORDS); k++) {
            joined += words[k].w
            if (!out.has(joined)) out.set(joined, words[i].at)
        }
    }
    return out
}

/**
 * Return the terms that appear in `text`, lowercased, deduped, in the order they
 * first appear in the text. Empty text or an empty term list finds nothing.
 * Terms are used as given: filtering (length, generic words) is the job of
 * `buildTerms`, so a caller passing "api" here gets it matched.
 *
 * Both sides are folded (see `fold`) and each term is looked for three ways:
 * as written (word-bounded), in the ASCII view (see `asciiView`), and squashed
 * across word gaps (see `squashedRuns`). Each extra way can only add a hit:
 * a false positive costs a word or one observation (see `redactLeaks`), a false
 * negative ships a client's name.
 *
 * @param text   the brief or any agent output to check
 * @param terms  terms from `buildTerms`
 * @returns the leaked terms; an empty array means the text is clean
 */
export function findLeaks(text: string, terms: string[]): string[] {
    if (!text || terms.length === 0) return []
    const folded = fold(text)
    const views = [asciiView(folded), encodedView(text)]
    let runs: Map<string, number> | null = null
    const hits: { term: string; at: number }[] = []
    const seen = new Set<string>()
    for (const raw of terms) {
        const term = norm(raw)
        if (!term || seen.has(term)) continue
        seen.add(term)
        const ft = fold(term)
        let at = Infinity
        const pattern = termPattern(ft)
        const m = pattern?.exec(folded)
        if (m) at = m.index
        if (!ft.includes("@")) {
            // The term in the same ASCII view, so both sides lose the same characters.
            const asciiTerm = asciiView(ft).trim()
            const ap = asciiTerm ? termPattern(asciiTerm) : null
            for (const v of views) {
                const am = ap?.exec(v)
                if (am && am.index < at) at = am.index
            }
            const squashed = ft.replace(/[^a-z0-9]/g, "")
            if (squashed.length >= SQUASH_MIN) {
                if (!runs) {
                    runs = squashedRuns(views[1])
                    // The folded view wins a tie: its positions are the exact ones.
                    for (const [k, v] of squashedRuns(views[0])) runs.set(k, v)
                }
                const sat = runs.get(squashed)
                if (sat !== undefined && sat < at) at = sat
            }
        }
        if (at !== Infinity) hits.push({ term, at })
    }
    // Array.prototype.sort is stable, so terms tied on position keep their input order.
    hits.sort((a, b) => a.at - b.at)
    return hits.map((h) => h.term)
}

/** What a redacted term is replaced with. Its word is in GENERIC, so it is never a term. */
const PLACEHOLDER = "[name]"

/**
 * Replace every direct match of a term in `text` with "[name]", then check
 * what is left with `findLeaks`.
 *
 * Only the plain view is cut out: the term matched case-insensitively,
 * word-bounded, a phrase across any run of whitespace, "-" or "_", and an email
 * as a substring (the same rules as findLeaks' first view, on the text as
 * written). The folded, ASCII and squashed views do not map back to a clean
 * span of the original text (folding changes lengths; a squashed hit spans
 * several words and the gaps between them), so a hit that only those views see
 * is reported as `residual` instead of guessed at. The caller must not pass
 * residual text on: it drops it.
 *
 * Longer terms go first, so "raymond tran" is replaced whole rather than
 * leaving "[name] tran" for the shorter term to finish.
 *
 * @param text   one observation (or any text) to clean
 * @param terms  terms from `buildTerms`
 * @returns the cleaned text, how many spans were replaced, and whether a match
 *   remains that could not be cut out
 */
export function redactLeaks(text: string, terms: string[]): { text: string; redacted: number; residual: boolean } {
    if (!text || terms.length === 0) return { text, redacted: 0, residual: false }
    const ordered = [...new Set(terms.map(norm).filter(Boolean))].sort((a, b) => b.length - a.length)
    let out = text
    let redacted = 0
    for (const term of ordered) {
        const p = termPattern(term)
        if (!p) continue
        out = out.replace(new RegExp(p.source, "giu"), () => {
            redacted++
            return PLACEHOLDER
        })
    }
    return { text: out, redacted, residual: findLeaks(out, terms).length > 0 }
}
