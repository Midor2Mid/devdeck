/**
 * Where Mission reads one project's "N changed" from on its poll.
 *
 * Mission used to ask twice for the same fact: `git:status` per project every
 * 10 s for the review queue, and `git:changes` per session directory every 8 s
 * for the tiles and the ownership map - two `status -uall` walks of the same
 * tree, about 4 spawns per project per tick. The count is now the LENGTH of
 * the list the session poll already read (both are `status --porcelain -uall`
 * through execGit, so they count the same entries).
 *
 * But a list cannot say WHY it failed, and `git:status` can: a folder that is
 * simply not a repo is an honest `0`, git missing is one sentence for every
 * project, a fresh `git init` is unborn (0, not its untracked files), and a
 * folder that is gone is `null`. So the list is only trusted for a project
 * whose last typed answer said it is a repo git could read; every other
 * project, and any list read that fails, goes back to `git:status`, which
 * re-decides the kind. A repo that becomes a plain folder is caught on the
 * first failed list; a plain folder that becomes a repo, on its next status.
 */

/** The fields of a `git:status` answer this decision reads. */
export interface StatusKind {
    isRepo: boolean
    gitMissing?: boolean
}

/** `list`: count `git:changes`. `status`: ask `git:status`, which also says why. */
export type CountSource = "list" | "status"

export function countSource(last: StatusKind | undefined): CountSource {
    return last !== undefined && last.isRepo && !last.gitMissing ? "list" : "status"
}
