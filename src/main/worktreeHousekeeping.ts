import { git as realGit, parseWorktreeList, removeWorktree, type GitRun, type Worktree } from "./worktrees"
import { isWithinRoots } from "./files"
import { sameDir } from "../shared/paths"
import { blockedReason, type WorktreeInfo } from "../shared/worktreeRules"

export type { WorktreeInfo }

/**
 * Worktree housekeeping: which of a project's worktrees are safe to throw away,
 * and the one guarded door that throws one away.
 *
 * Every fact a row shows is computed here, in main, from git - and the remove
 * handler recomputes all of them rather than trusting what the renderer last
 * displayed. The window can be minutes stale; the guard cannot.
 */

export interface WorktreeReport {
    /** False means `git worktree list` did not answer - NOT that there are none. */
    ok: boolean
    /** The branch "merged" is measured against, or null when none could be found. */
    defaultBranch: string | null
    list: WorktreeInfo[]
}

/** Does `target` sit inside (or equal) `root`? Injectable for tests. */
export type Within = (target: string, root: string) => boolean
const realWithin: Within = (target, root) => isWithinRoots(target, [root])

/**
 * The repo's default branch name, as plainly as git will say it.
 *
 * origin/HEAD first, because that is the branch the remote calls default and a
 * PR merges into. Then a local `main` or `master`, the two names a repo with no
 * remote almost always uses. Anything else is null, and null is shown as "could
 * not tell", never guessed - a wrong default would make every branch look
 * unmerged, or worse, make an unmerged one look merged.
 */
export async function defaultBranch(repo: string, git: GitRun = realGit): Promise<string | null> {
    const head = await git(repo, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])
    if (head.ok) {
        const name = head.stdout.trim().replace(/^origin\//, "")
        if (name) return name
    }
    for (const name of ["main", "master"]) {
        const r = await git(repo, ["rev-parse", "--verify", "--quiet", "refs/heads/" + name])
        if (r.ok) return name
    }
    return null
}

/** Count non-empty lines of `git status --porcelain`. Pure. */
export function countStatus(porcelain: string): number {
    return porcelain.split("\n").filter((l) => l.trim().length > 0).length
}

/**
 * How many commits `ref` has that the default branch does not, measured
 * against both the local default and origin's copy and taking the smaller.
 *
 * Both, because the common way a branch gets merged is a PR on the remote, and
 * until the user pulls, local `main` does not have it yet - the worktree would
 * read "not merged" for something GitHub already merged. Either ref saying 0 is
 * a true statement that nothing would be lost.
 */
export async function commitsAhead(
    repo: string,
    ref: string,
    base: string,
    git: GitRun = realGit
): Promise<number | null> {
    let best: number | null = null
    for (const b of [base, "origin/" + base]) {
        const exists = await git(repo, ["rev-parse", "--verify", "--quiet", b + "^{commit}"])
        if (!exists.ok) continue
        const r = await git(repo, ["rev-list", "--count", `${b}..${ref}`])
        if (!r.ok) continue
        const n = Number.parseInt(r.stdout.trim(), 10)
        if (!Number.isFinite(n) || n < 0) continue
        best = best === null ? n : Math.min(best, n)
        if (best === 0) break
    }
    return best
}

/** The facts for one worktree. */
async function describe(
    repo: string,
    wt: Worktree,
    base: string | null,
    liveCwds: string[],
    git: GitRun,
    within: Within
): Promise<WorktreeInfo> {
    const running = liveCwds.filter((cwd) => within(cwd, wt.path)).length
    if (wt.main) return { ...wt, dirty: null, ahead: null, running }
    const status = await git(wt.path, ["status", "--porcelain"])
    const dirty = status.ok ? countStatus(status.stdout) : null
    // A detached worktree has no branch name; its HEAD commit is the ref.
    const ref = wt.branch && wt.branch !== "(detached)" ? "refs/heads/" + wt.branch : wt.head
    const ahead = base && ref ? await commitsAhead(repo, ref, base, git) : null
    return { ...wt, dirty, ahead, running }
}

/** Every worktree of `repo` with the facts removal depends on. */
export async function worktreeReport(
    repo: string,
    liveCwds: string[],
    git: GitRun = realGit,
    within: Within = realWithin
): Promise<WorktreeReport> {
    const r = await git(repo, ["worktree", "list", "--porcelain"])
    if (!r.ok) return { ok: false, defaultBranch: null, list: [] }
    const base = await defaultBranch(repo, git)
    const list = await Promise.all(
        parseWorktreeList(r.stdout).map((wt) => describe(repo, wt, base, liveCwds, git, within))
    )
    return { ok: true, defaultBranch: base, list }
}

/**
 * Remove one worktree, only when it is merged, clean and idle.
 *
 * `path` is an ADDRESS, not an instruction: it selects a row from git's own
 * list of this repo's worktrees, and the removal is handed git's spelling of
 * that row's path. A path that is not one of them - another repo's worktree,
 * the main tree, any folder at all - matches nothing and is refused. Then every
 * fact is recomputed and `blockedReason` is asked again, so a row that went
 * dirty or got a pane after the window last refreshed is refused here.
 */
export async function removeMergedWorktree(
    repo: string,
    path: unknown,
    liveCwds: string[],
    git: GitRun = realGit,
    within: Within = realWithin,
    remove: (repo: string, path: string) => Promise<{ ok: boolean; error?: string }> = removeWorktree
): Promise<{ ok: boolean; error?: string }> {
    if (typeof path !== "string" || !path) return { ok: false, error: "No worktree given." }
    const report = await worktreeReport(repo, liveCwds, git, within)
    if (!report.ok) return { ok: false, error: "Couldn't read this project's worktrees." }
    const row = report.list.find((w) => sameDir(w.path, path))
    if (!row) return { ok: false, error: "That folder isn't one of this project's worktrees." }
    const why = blockedReason(row, report.defaultBranch)
    if (why) return { ok: false, error: why }
    return remove(repo, row.path)
}
