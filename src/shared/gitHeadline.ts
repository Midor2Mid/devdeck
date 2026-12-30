// Mission's per-project git line: the payload main computes (main/gitHeadline.ts)
// and the renderer draws (renderer/src/missionGitRow.ts). Types only.

/** Where the branch stands against its upstream. */
export type HeadlineUpstream =
    /** Tracking a ref that exists: commits ahead / behind it, as of the last fetch. */
    | { kind: "tracking"; name: string; ahead: number; behind: number }
    /** No upstream configured. */
    | { kind: "none" }
    /** Configured, but the remote ref is gone (deleted upstream, pruned). */
    | { kind: "gone"; name: string }
    /** Not a question that has an answer: a detached HEAD, or a branch with no commits. */
    | { kind: "n/a" }

export interface GitHeadline {
    /** Branch name, or null for a detached HEAD. */
    branch: string | null
    /** Short commit id HEAD is detached at. Only set when `branch` is null. */
    detachedAt?: string
    upstream: HeadlineUpstream
    /** The commit HEAD points at, or null when the branch has no commits yet. */
    last: { subject: string; at: number } | null
}

/**
 * Three answers, because there are three. `not-repo` is a fact about the
 * folder; `unknown` is a fact about us - git ran and we could not read it (a
 * timeout, a corrupt repo, a folder that is gone). The renderer must not draw
 * either as a clean branch.
 */
export type GitHeadlineResult =
    | { kind: "ok"; head: GitHeadline }
    | { kind: "not-repo" }
    | { kind: "unknown" }
    /** git itself could not be run: nothing is known about the folder. */
    | { kind: "no-git" }
    /** The project's folder does not resolve (moved, deleted, unmounted). Not a fact about git. */
    | { kind: "no-folder" }
