/**
 * The rules for removing a worktree, shared by the Worktrees window (which
 * shows the sentences) and main's remove handlers (which refuse on them). One
 * function per question, so a button and its guard cannot disagree about what
 * is safe.
 *
 * Two doors:
 *  - ONE-CLICK (`blockedReason`): nothing at all is lost. Nothing ahead of the
 *    default branch, no tracked changes, no untracked files, no ignored files
 *    (a `.env`, a local database and build output are all ignored, and
 *    `git worktree remove` deletes ignored files without asking). Links don't
 *    count: removal deletes them as links and never touches their target.
 *  - CONFIRMED (`confirmBlockedReason` + `lossLines`): main shows a dialog
 *    naming what will be lost, and only then removes - with --force when git
 *    would otherwise refuse.
 * Both refuse the main tree and any worktree a terminal is open in.
 */

/** The facts a row is judged on. Structural, so main's and preload's types both fit. */
export interface WorktreeInfo {
    path: string
    branch: string
    head: string
    /** The repo's primary working tree - never removable. */
    main: boolean
    /** Locked in git (`git worktree lock`); the reason, or "". Absent when not locked. */
    locked?: string
    /**
     * Git lists it as prunable (folder gone) or it is a network path. Nothing is
     * run in or measured under such a folder, and it is never removed from here.
     */
    unreachable: boolean
    /** Tracked files with changes (modified, staged, deleted). null = git status did not answer. */
    dirty: number | null
    /** Untracked files and folders, as git names them, links excluded. null with `dirty`. */
    untracked: string[] | null
    /** Ignored files and folders, as git names them, links excluded. null with `dirty`. */
    ignored: string[] | null
    /**
     * Commits on this worktree's branch that the default branch (local or
     * origin) does not have. 0 = nothing ahead, which is true both for a merged
     * branch and for one that never got a commit. null = could not tell.
     */
    ahead: number | null
    /**
     * Populated submodules inside it (gitlinks whose folder has content).
     * Their work is invisible to the status above - automatic reads pass
     * `--ignore-submodules=dirty` so a submodule's own config cannot run
     * anything - so a populated submodule is an UNKNOWN: one click refuses,
     * and the confirm dialog names it. Absent = none.
     */
    submodules?: string[]
    /**
     * Live terminal panes whose STARTING folder is inside this worktree. A pane
     * that started elsewhere and `cd`'d in is not seen - main knows a pane's
     * spawn cwd, not its current one. Git's own dirty check is the second lock
     * for tracked and untracked files; the ignored-file and link rules above
     * are what cover the rest.
     */
    running: number
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const detached = (info: Pick<WorktreeInfo, "branch">): boolean => !info.branch || info.branch === "(detached)"

/** "a, b, +3": the first few names, for a row or a dialog line. Pure. */
export function nameList(names: string[], max = 3): string {
    const shown = names.slice(0, max).join(", ")
    return names.length > max ? `${shown}, +${names.length - max}` : shown
}

/** What removal would delete besides tracked changes: untracked + ignored names. */
export function looseFiles(info: Pick<WorktreeInfo, "untracked" | "ignored">): string[] {
    return [...(info.untracked ?? []), ...(info.ignored ?? [])]
}

/** The refusals both doors share. */
function sharedRefusal(
    info: Pick<WorktreeInfo, "main" | "unreachable" | "running" | "dirty" | "locked">
): string | null {
    if (info.main) return "This is the project's own folder, not a worktree."
    // A lock is the user telling git "don't remove or prune this". The folder
    // is deleted before git is asked anything, so git's own lock refusal never
    // gets a vote - it has to be honoured here, by both doors (and so by the
    // re-check after the confirm dialog too).
    if (info.locked !== undefined) {
        const why = info.locked ? `: ${info.locked}` : ""
        return `Locked in git${why}. Unlock it with git worktree unlock to remove it.`
    }
    if (info.unreachable) return "Git says this folder is missing or on another computer. Run git worktree prune in a terminal."
    if (info.running > 0) {
        return `${plural(info.running, "terminal is", "terminals are")} open in it. Close ${info.running === 1 ? "it" : "them"} first.`
    }
    if (info.dirty === null) return "Couldn't read its git status, so DevDeck can't say what removing it would lose."
    return null
}

/**
 * Why this worktree cannot be removed with ONE CLICK, or null when it can.
 * Order is the order a user would fix things in. Every unknown refuses.
 */
export function blockedReason(info: WorktreeInfo, base: string | null): string | null {
    const shared = sharedRefusal(info)
    if (shared) return shared
    const dirty = info.dirty ?? 0
    if (dirty > 0) return `${plural(dirty, "uncommitted change", "uncommitted changes")}.`
    const loose = looseFiles(info)
    if (loose.length > 0) return `Would also delete ${nameList(loose)}.`
    if (info.submodules?.length) {
        return `Has ${plural(info.submodules.length, "submodule", "submodules")} (${nameList(info.submodules)}) whose changes DevDeck can't check.`
    }
    if (info.ahead === null) {
        return base
            ? `Couldn't tell whether its commits are in ${base}.`
            : "Couldn't find a main or master branch to compare it with."
    }
    if (info.ahead > 0) return `${plural(info.ahead, "commit", "commits")} ahead of ${base ?? "the default branch"}.`
    return null
}

/**
 * Why even the CONFIRMED removal is refused, or null when it may be offered.
 * On top of the shared refusals: a detached worktree's own commits are on no
 * branch, so removing it would leave them unreachable - the one loss a dialog
 * cannot make safe.
 */
export function confirmBlockedReason(info: WorktreeInfo): string | null {
    const shared = sharedRefusal(info)
    if (shared) return shared
    if (detached(info) && info.ahead !== 0) return "Its commits aren't on any branch. Create a branch for them first."
    return null
}

/** Does git need --force? Only for tracked or untracked changes; ignored files it deletes anyway. */
export function needsForce(info: Pick<WorktreeInfo, "dirty" | "untracked">): boolean {
    return (info.dirty ?? 0) > 0 || (info.untracked?.length ?? 0) > 0
}

/** The confirm dialog's lines: exactly what will be lost and what is kept. Pure. */
export function lossLines(info: WorktreeInfo, base: string | null): string[] {
    const lines: string[] = []
    if (info.dirty) {
        lines.push(`${plural(info.dirty, "uncommitted change", "uncommitted changes")} to tracked files will be lost.`)
    }
    if (info.untracked?.length) lines.push(`Untracked, will be deleted: ${nameList(info.untracked, 5)}.`)
    if (info.ignored?.length) lines.push(`Ignored by git, will be deleted: ${nameList(info.ignored, 5)}.`)
    if (info.submodules?.length) {
        lines.push(
            `Submodules, deleted with anything uncommitted inside them (not checked): ${nameList(info.submodules, 5)}.`
        )
    }
    if (!detached(info)) {
        const what =
            info.ahead && info.ahead > 0
                ? `Its ${plural(info.ahead, "commit", "commits")} ahead of ${base ?? "the default branch"} stay`
                : "Its commits stay"
        lines.push(`${what} on the branch "${info.branch}", which is kept.`)
    }
    lines.push("Linked folders inside it are removed as links. What they point to is not touched.")
    return lines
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

/**
 * The row's branch fact in words. Says what `rev-list --count` knows - how far
 * ahead - and never "merged": a branch with no commits is also 0 ahead, and
 * "merged" would assert an event the data does not record. Pure.
 */
export function mergeWords(ahead: number | null, base: string | null): string {
    const b = base ?? "the default branch"
    if (ahead === null) return `couldn't compare with ${b}`
    if (ahead === 0) return `nothing ahead of ${b}`
    return `${plural(ahead, "commit", "commits")} ahead of ${b}`
}
