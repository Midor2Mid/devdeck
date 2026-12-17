/**
 * The one rule for "can this worktree be removed with a click", shared by the
 * Worktrees window (which shows the sentence) and main's remove handler (which
 * refuses on it). One function, so the button and the guard cannot disagree
 * about what safe means.
 */

/** The facts a row is judged on. Structural, so main's and preload's types both fit. */
export interface WorktreeInfo {
    path: string
    branch: string
    head: string
    /** The repo's primary working tree - never removable. */
    main: boolean
    /** Uncommitted entries (modified, staged or untracked). null = git status did not answer. */
    dirty: number | null
    /**
     * Commits on this worktree's branch that the default branch does not have.
     * 0 means everything it holds is already merged. null = we could not tell
     * (no default branch found, or rev-list failed) - never read as merged.
     */
    ahead: number | null
    /** Live terminal panes whose working directory is inside this worktree. */
    running: number
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Why this worktree cannot be removed with one click, in a sentence - or null
 * when it can. Pure, and the ONLY rule: the renderer shows this sentence and
 * the remove handler refuses on it, so the button and the guard cannot
 * disagree about what "safe" means.
 *
 * Order is the order a user would fix things in: a running pane first (close
 * it), then uncommitted work, then unmerged commits. Every unknown refuses.
 */
export function blockedReason(
    info: Pick<WorktreeInfo, "main" | "dirty" | "ahead" | "running">,
    base: string | null
): string | null {
    if (info.main) return "This is the project's own folder, not a worktree."
    if (info.running > 0) {
        return `${plural(info.running, "terminal is", "terminals are")} open in it. Close ${info.running === 1 ? "it" : "them"} first.`
    }
    if (info.dirty === null) return "Couldn't read its git status, so it might hold uncommitted work."
    if (info.dirty > 0) return `${plural(info.dirty, "uncommitted change", "uncommitted changes")}. Commit or discard first.`
    if (info.ahead === null) {
        return base
            ? `Couldn't tell whether it's merged into ${base}.`
            : "Couldn't find a main or master branch to check it's merged."
    }
    if (info.ahead > 0) {
        return `${plural(info.ahead, "commit isn't", "commits aren't")} merged into ${base ?? "the default branch"} yet.`
    }
    return null
}


/** A byte count for a row: "412 MB", "1.3 GB". Pure. */
export function formatBytes(bytes: number): string {
    const units = ["bytes", "KB", "MB", "GB", "TB"]
    let n = bytes
    let u = 0
    while (n >= 1024 && u < units.length - 1) {
        n /= 1024
        u++
    }
    if (u === 0) return `${Math.round(n)} ${n === 1 ? "byte" : "bytes"}`
    return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[u]}`
}

/** The row's merge fact in words. Unknown stays unknown. Pure. */
export function mergeWords(ahead: number | null, base: string | null): string {
    if (ahead === null) return "merge state unknown"
    if (ahead === 0) return `merged into ${base ?? "the default branch"}`
    return `${plural(ahead, "commit", "commits")} not merged`
}
