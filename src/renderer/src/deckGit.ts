import type { GitStatus } from "../../preload/index"

/**
 * The words the deck's git region shows when it has no branch to show.
 *
 * It rendered only under `git?.isRepo`, so three different truths painted as
 * the same blank: the first read still running (observed for 20s+ while seven
 * shells started), a folder that is not a repository, and a read that failed.
 * A blank is itself a claim - "nothing here" - and two of those three are not
 * that. The words are Mission's own, so the two surfaces agree.
 *
 * `git` is null until a read lands; `failed` is the IPC itself rejecting
 * before any read did. Null when there is a branch (the region shows it) or no
 * folder to ask about.
 */
export function deckGitNote(git: GitStatus | null, failed: boolean, hasPath: boolean): string | null {
    if (!hasPath) return null
    if (git === null) return failed ? "couldn't read git" : "reading git…"
    if (git.gitMissing) return "git not found"
    if (git.isRepo) return null
    // A failed re-read keeps the last answer with changes: null, which would
    // otherwise read as a missing folder.
    if (failed) return "couldn't read git"
    if (git.unborn) return "no commits yet"
    // gitStatus answers changes: null on this path only when the folder itself
    // does not resolve - that is not "not a repository", it is no folder.
    return git.changes === null ? "folder not found" : "not a git repository"
}
