/**
 * `.worktreeinclude`: the shape of what a new worktree was given, and the pure
 * parts of deciding it. The filesystem side lives in `main/worktreeInclude.ts`.
 *
 * `.worktreeinclude` sits at the repo root and lists, in gitignore syntax, the
 * ignored files a fresh checkout needs to build (`.env`, local config). Claude
 * Code and Orca read the same file name, so a repo that already has one needs
 * nothing DevDeck-specific.
 */

/** Total bytes copied into one new tree. Above it, whole groups are skipped. */
export const INCLUDE_MAX_BYTES = 1024 * 1024 * 1024 // 1 GiB
/** Total files copied into one new tree. */
export const INCLUDE_MAX_FILES = 20_000
/** The `.worktreeinclude` file itself: a pattern list, never this big. */
export const INCLUDE_LIST_MAX_BYTES = 64 * 1024
/** Skipped entries reported by name; the rest are counted in `moreSkipped`. */
export const INCLUDE_REPORT_MAX_SKIPPED = 50

export interface IncludeCopied {
    /** Display form (see `escapeName`). The file, or `<folder>/` when several files under one top-level folder were copied. */
    path: string
    files: number
    bytes: number
}

export interface IncludeSkipped {
    /** Display form (see `escapeName`), not a path to open. */
    path: string
    reason: string
}

/**
 * What happened to a repo's `.worktreeinclude` when a tree was created.
 * Absent from the create result entirely when the repo has no such file.
 */
export interface IncludeReport {
    copied: IncludeCopied[]
    skipped: IncludeSkipped[]
    /** Skipped entries beyond `INCLUDE_REPORT_MAX_SKIPPED`, counted, not named. */
    moreSkipped: number
    /** The list could not be applied at all (unreadable, git failed). Nothing was copied. */
    error?: string
}

/**
 * The top-level entry a repo-relative path belongs to (`node_modules/a/b.js`
 * -> `node_modules`). The unit of the size budget: a folder is copied whole or
 * not at all, because half a `node_modules` is worse than none.
 */
export function groupKeyOf(rel: string): string {
    const i = rel.indexOf("/")
    return i < 0 ? rel : rel.slice(0, i)
}

export interface BudgetGroup {
    key: string
    files: number
    bytes: number
}

/**
 * Which groups fit the budget. Smallest first, so one oversized folder cannot
 * crowd out the `.env` the list was written for. A group that does not fit is
 * refused whole; smaller groups after it may still fit. Pure.
 */
export function planBudget(
    groups: BudgetGroup[],
    maxBytes: number,
    maxFiles: number
): { accepted: BudgetGroup[]; refused: BudgetGroup[] } {
    const sorted = [...groups].sort((a, b) => a.bytes - b.bytes || a.files - b.files || (a.key < b.key ? -1 : 1))
    const accepted: BudgetGroup[] = []
    const refused: BudgetGroup[] = []
    let bytes = 0
    let files = 0
    for (const g of sorted) {
        if (bytes + g.bytes <= maxBytes && files + g.files <= maxFiles) {
            accepted.push(g)
            bytes += g.bytes
            files += g.files
        } else {
            refused.push(g)
        }
    }
    return { accepted, refused }
}

/**
 * The lines of a `.worktreeinclude` that name one exact path (no glob, not a
 * negation), normalised to repo-relative form. Used only to say "not found"
 * about an entry that matched nothing; matching itself is git's job. Pure.
 */
export function literalEntries(text: string): string[] {
    const out: string[] = []
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.replace(/\s+$/, "")
        if (!line || line.startsWith("#") || line.startsWith("!")) continue
        if (/[*?[\\]/.test(line)) continue
        const rel = line.replace(/^\/+/, "").replace(/\/+$/, "")
        if (rel) out.push(rel)
    }
    return out
}

/**
 * A file name made safe to show: every control and invisible format character
 * (bidi overrides like U+202E, zero-width characters, newlines) becomes a
 * visible `\u{202e}`. Escaped rather than stripped, because stripping turns
 * one name into a different, real-looking one. Pure.
 */
export function escapeName(s: string): string {
    return s.replace(
        /[\u0000-\u001f\u007f-\u009f\p{Cf}\u2028\u2029]/gu,
        (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`
    )
}

/** "1.2 MB" — for the one-line summary. */
export function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/**
 * One line for the activity feed. Names what was copied and what was not, so
 * the line can never read as "your files are there" when some are not. Pure.
 */
export function describeInclude(r: IncludeReport): string {
    if (r.error) return escapeName(`.worktreeinclude not applied: ${r.error}`)
    const names = (xs: string[]): string => {
        const shown = xs.slice(0, 4).join(", ")
        return xs.length > 4 ? `${shown} and ${xs.length - 4} more` : shown
    }
    const parts: string[] = []
    if (r.copied.length) {
        parts.push("copied " + names(r.copied.map((c) => (c.files > 1 ? `${c.path} (${c.files} files)` : c.path))))
    } else {
        parts.push("copied nothing")
    }
    const skippedCount = r.skipped.length + r.moreSkipped
    if (skippedCount) {
        const listed = r.skipped.map((s) => `${s.path} (${s.reason})`)
        const extra = r.moreSkipped ? `; ${r.moreSkipped} more skipped` : ""
        parts.push("skipped " + names(listed) + extra)
    }
    // Names are escaped in main already; again here because this line is what
    // reaches the screen, whatever built the report.
    return escapeName(".worktreeinclude: " + parts.join("; "))
}
