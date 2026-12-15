/**
 * Stage 3 guard of the Ideas report: a deterministic leak check over the briefs
 * the agents write. A run stops if a brief mentions a client or project name,
 * a path segment, or the user's own name or email. No model is involved: the
 * check is a plain string match, so its result is the same every time.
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
    "documents", "downloads", "onedrive", "workspace", "clients"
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
 * Return the terms that appear in `text`, lowercased, deduped, in the order they
 * first appear in the text. Empty text or an empty term list finds nothing.
 * Terms are used as given: filtering (length, generic words) is the job of
 * `buildTerms`, so a caller passing "api" here gets it matched.
 *
 * @param text   the brief or any agent output to check
 * @param terms  terms from `buildTerms`
 * @returns the leaked terms; an empty array means the text is clean
 */
export function findLeaks(text: string, terms: string[]): string[] {
    if (!text || terms.length === 0) return []
    const hits: { term: string; at: number }[] = []
    const seen = new Set<string>()
    for (const raw of terms) {
        const term = norm(raw)
        if (!term || seen.has(term)) continue
        seen.add(term)
        const pattern = termPattern(term)
        if (!pattern) continue
        const m = pattern.exec(text)
        if (m) hits.push({ term, at: m.index })
    }
    // Array.prototype.sort is stable, so terms tied on position keep their input order.
    hits.sort((a, b) => a.at - b.at)
    return hits.map((h) => h.term)
}
