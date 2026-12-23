import { execFile } from "child_process"
import { basename, dirname, join, resolve } from "path"
import type { IncludeReport } from "../shared/worktreeInclude"
import { applyWorktreeInclude } from "./worktreeInclude"

/**
 * Git worktree management for agent-per-worktree workflows. Each agent can run
 * in its own worktree (separate dir + branch) so parallel agents on one repo
 * don't trample each other. Worktrees live in a sibling `<name>.worktrees/`
 * folder so they're never nested inside the main working tree.
 */

const OPTS = { timeout: 8000, windowsHide: true } as const

export interface GitResult {
    ok: boolean
    stdout: string
    stderr: string
}

/** How a git call is made - injectable so the guards are testable without a repo. */
export type GitRun = (cwd: string, args: string[]) => Promise<GitResult>

export interface Worktree {
    path: string
    branch: string
    head: string
    /** True for the repo's primary working tree (not removable). */
    main: boolean
    /** Git marks it prunable: its folder is gone or its gitdir is broken. */
    prunable?: boolean
    /**
     * Git marks it locked (`git worktree lock`): "don't remove or prune this".
     * The reason, or "" when none was given. Absent when not locked.
     */
    locked?: string
}

/** Where this repo's managed worktrees live (a sibling directory). */
export function worktreeBase(repoPath: string): string {
    return join(dirname(repoPath), basename(repoPath) + ".worktrees")
}

/** Sanitize a user branch name into something git + the filesystem accept. */
export function safeBranch(name: string): string {
    return (
        name
            .trim()
            .replace(/\s+/g, "-")
            .replace(/[^\w./-]/g, "")
            .replace(/^[-/.]+/, "")
            .replace(/\.lock$/i, "")
            .slice(0, 80) || "agent-work"
    )
}

/** Parse `git worktree list --porcelain` output. Pure. */
export function parseWorktreeList(porcelain: string): Worktree[] {
    const out: Worktree[] = []
    let cur: Partial<Worktree> = {}
    const flush = (): void => {
        if (cur.path) {
            out.push({
                path: cur.path,
                branch: cur.branch ?? "",
                head: cur.head ?? "",
                main: false,
                ...(cur.prunable ? { prunable: true } : {}),
                ...(cur.locked !== undefined ? { locked: cur.locked } : {})
            })
        }
        cur = {}
    }
    for (const raw of porcelain.split("\n")) {
        const line = raw.trim()
        if (line.startsWith("worktree ")) {
            flush()
            cur.path = line.slice("worktree ".length)
        } else if (line.startsWith("HEAD ")) {
            cur.head = line.slice("HEAD ".length).slice(0, 8)
        } else if (line.startsWith("branch ")) {
            cur.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "")
        } else if (line === "locked" || line.startsWith("locked ")) {
            cur.locked = line.slice("locked".length).trim()
        } else if (line === "prunable" || line.startsWith("prunable ")) {
            cur.prunable = true
        } else if (line === "detached") {
            cur.branch = "(detached)"
        }
    }
    flush()
    if (out.length) out[0].main = true
    return out
}

/** Run git in `cwd`, never throwing: a failure is `ok: false`. */
export function git(cwd: string, args: string[]): Promise<GitResult> {
    return new Promise((resolve) => {
        execFile("git", args, { cwd, ...OPTS }, (err, stdout, stderr) => {
            resolve({ ok: !err, stdout: stdout ?? "", stderr: stderr ?? "" })
        })
    })
}

/**
 * The trees this repo has, and whether we could find out at all.
 *
 * `{ ok, list }` rather than a bare array, because a bare array said the same
 * thing twice: `[]` was BOTH "this project has only its main working tree" -
 * the common case, since the worktree toggle defaults off - and "git worktree
 * list failed". The modal rendered both as an empty list, which is unknown
 * rendered as zero. That is the conflation `listChanges` was fixed for
 * (tests/changes.test.ts pins that a non-repo directory reads unknown) and the
 * one `nextChangedCounts` was flagged for.
 *
 * Not a throw, which is how `listChanges` says it: that one's callers were
 * happy to treat a failure as nothing-to-show, and this one's caller has to
 * render three different sentences. An exception would be collapsed back to two
 * at the first `.catch(() => [])` a future edit reaches for.
 */
export interface WorktreeList {
    /** False means `git worktree list` did not answer — NOT that there are none. */
    ok: boolean
    list: Worktree[]
}

export async function listWorktrees(repoPath: string): Promise<WorktreeList> {
    const r = await git(repoPath, ["worktree", "list", "--porcelain"])
    if (!r.ok) return { ok: false, list: [] }
    return { ok: true, list: parseWorktreeList(r.stdout) }
}

export interface AddWorktreeResult {
    ok: boolean
    path?: string
    branch?: string
    error?: string
    /** What the repo's `.worktreeinclude` gave the tree. Absent when it has none. */
    include?: IncludeReport
}

/**
 * Create a worktree on a new branch (or check out an existing branch), then
 * apply the repo's `.worktreeinclude` (see `worktreeInclude.ts`). A copy
 * problem never fails the creation: the tree exists, and `include` says what
 * it got.
 */
export async function addWorktree(
    repoPath: string,
    rawBranch: string,
    base?: string
): Promise<AddWorktreeResult> {
    const branch = safeBranch(rawBranch)
    const path = join(worktreeBase(repoPath), branch)
    // Does the branch already exist?
    const exists = await git(repoPath, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch])
    const args = exists.ok
        ? ["worktree", "add", path, branch]
        : ["worktree", "add", path, "-b", branch, ...(base ? [base] : [])]
    const r = await git(repoPath, args)
    if (!r.ok) return { ok: false, error: r.stderr.trim() || "git worktree add failed" }
    // The list lives at the repo's top, and the new tree mirrors the top, even
    // when the project folder is a subfolder of the repo.
    const top = await git(repoPath, ["rev-parse", "--show-toplevel"])
    const srcRoot = top.ok && top.stdout.trim() ? resolve(top.stdout.trim()) : repoPath
    const include = await applyWorktreeInclude(srcRoot, path)
    return { ok: true, path, branch, ...(include ? { include } : {}) }
}

// Removal lives in worktreeRemove.ts, and only there: it unlinks every link in
// the tree before git is allowed to delete anything (a junction followed by
// git's recursive delete wipes the junction's target).
