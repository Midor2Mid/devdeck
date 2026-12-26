import { lstatSync, readdirSync } from "fs"
import { join } from "path"
import { git as realGit, parseWorktreeList, type GitRun, type Worktree } from "./worktrees"
import { isWithinRoots } from "./files"
import { sameDir } from "../shared/paths"
import {
    blockedReason,
    confirmBlockedReason,
    lossLines,
    needsForce,
    type WorktreeInfo
} from "../shared/worktreeRules"

export type { WorktreeInfo }

/**
 * Worktree housekeeping: which of a project's worktrees are safe to throw away,
 * and the two guarded doors that throw one away.
 *
 * Every fact a row shows is computed here, in main, from git - and each remove
 * handler recomputes all of them rather than trusting what the renderer last
 * displayed. The window can be minutes stale; the guard cannot.
 */

export interface WorktreeReport {
    /** False means `git worktree list` did not answer - NOT that there are none. */
    ok: boolean
    /** The branch "ahead" is measured against, or null when none could be found. */
    defaultBranch: string | null
    list: WorktreeInfo[]
}

/** Does `target` sit inside (or equal) `root`? Injectable for tests. */
export type Within = (target: string, root: string) => boolean
const realWithin: Within = (target, root) => isWithinRoots(target, [root])

/** Is this path a link? Injectable for tests. Unreadable reads as "not a link", so it is listed as a loss. */
export type IsLink = (p: string) => boolean
const realIsLink: IsLink = (p) => {
    try {
        return lstatSync(p).isSymbolicLink()
    } catch {
        return false
    }
}

/** The removal itself (worktreeRemove.removeWorktreeFolder, with its link walk bound). */
export type Remover = (repo: string, path: string, opts: { force: boolean }) => Promise<{ ok: boolean; error?: string }>

/**
 * Is `name` safe to put on a git command line as a branch?
 *
 * origin/HEAD is repo metadata - a copied checkout or a remote can set it to
 * `--output=C:/x`, which is a valid refname, and `git diff --output=…` then
 * writes a file anywhere on the drive. `check-ref-format --branch` is git's own
 * rule for a branch name and rejects that; a leading `-` is refused before git
 * is even asked, because asking would pass it as an option too.
 */
export async function isSafeBranchName(repo: string, name: string, git: GitRun = realGit): Promise<boolean> {
    if (!name || name.startsWith("-") || /[\s\0]/.test(name)) return false
    const r = await git(repo, ["check-ref-format", "--branch", name])
    return r.ok && r.stdout.trim() === name
}

/**
 * The repo's default branch name, as plainly as git will say it.
 *
 * origin/HEAD first, because that is the branch the remote calls default and a
 * PR merges into. Then a local `main` or `master`. Anything else is null, and
 * null is shown as "couldn't compare", never guessed. Every name is validated
 * (isSafeBranchName) before anything uses it.
 */
export async function defaultBranch(repo: string, git: GitRun = realGit): Promise<string | null> {
    const head = await git(repo, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])
    if (head.ok) {
        const name = head.stdout.trim().replace(/^origin\//, "")
        if (await isSafeBranchName(repo, name, git)) return name
    }
    for (const name of ["main", "master"]) {
        const r = await git(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", "refs/heads/" + name])
        if (r.ok) return name
    }
    return null
}

/**
 * How many commits `ref` has that the default branch does not, measured
 * against both the local default and origin's copy and taking the smaller.
 *
 * Both, because the common way a branch gets merged is a PR on the remote, and
 * until the user pulls, local `main` does not have it yet. Every revision goes
 * after `--end-of-options`, so a name that slipped past validation is read as
 * a revision and never as an option.
 */
export async function commitsAhead(
    repo: string,
    ref: string,
    base: string,
    git: GitRun = realGit
): Promise<number | null> {
    let best: number | null = null
    for (const b of [base, "origin/" + base]) {
        const exists = await git(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", b + "^{commit}"])
        if (!exists.ok) continue
        const r = await git(repo, ["rev-list", "--count", "--end-of-options", `${b}..${ref}`])
        if (!r.ok) continue
        const n = Number.parseInt(r.stdout.trim(), 10)
        if (!Number.isFinite(n) || n < 0) continue
        best = best === null ? n : Math.min(best, n)
        if (best === 0) break
    }
    return best
}

/**
 * `git status --porcelain -z --ignored=matching` split into what removal
 * would touch. Pure.
 *
 * `--ignored=matching` names an ignored folder once (`node_modules/`) rather
 * than every file in it. A rename or copy record carries its original path as
 * an extra NUL field, consumed here - in either status column.
 */
export function parseStatusIgnored(out: string): { dirty: number; untracked: string[]; ignored: string[] } {
    const fields = out.split("\0")
    let dirty = 0
    const untracked: string[] = []
    const ignored: string[] = []
    for (let i = 0; i < fields.length; i++) {
        const f = fields[i]
        if (f.length < 4) continue
        const xy = f.slice(0, 2)
        const path = f.slice(3)
        if (xy === "??") untracked.push(path)
        else if (xy === "!!") ignored.push(path)
        else dirty++
        if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") i++
    }
    return { dirty, untracked, ignored }
}

/**
 * A folder git lists that DevDeck will not run anything in: prunable (gone or
 * broken), or on a network share - running git or a size walk there reaches
 * out to another machine on the say-so of repo metadata.
 */
export function isUnreachable(wt: Worktree): boolean {
    return !!wt.prunable || /^(\\\\|\/\/)/.test(wt.path)
}

/** Does this folder hold anything? Missing = no; unreadable = yes (unknown refuses). */
export type HasContent = (p: string) => boolean
const realHasContent: HasContent = (p) => {
    try {
        return readdirSync(p).length > 0
    } catch (err) {
        return (err as NodeJS.ErrnoException).code !== "ENOENT"
    }
}

/**
 * Submodules checked out inside `wt` (gitlinks, mode 160000, whose folder has
 * content), or null when git could not list them. Status runs with
 * `--ignore-submodules=dirty` (a submodule's own config must not run during
 * an automatic read), so their uncommitted work is not in the dirty count;
 * removal treats each as an unknown instead of as clean.
 */
export async function populatedSubmodules(
    wt: string,
    git: GitRun = realGit,
    hasContent: HasContent = realHasContent
): Promise<string[] | null> {
    const r = await git(wt, ["ls-files", "-s", "-z"])
    if (!r.ok) return null
    const out: string[] = []
    for (const rec of r.stdout.split("\0")) {
        const tab = rec.indexOf("\t")
        if (tab === -1 || !rec.startsWith("160000 ")) continue
        const p = rec.slice(tab + 1)
        if (hasContent(join(wt, p)) && !out.includes(p)) out.push(p)
    }
    return out
}

/** The facts for one worktree. */
async function describe(
    repo: string,
    wt: Worktree,
    base: string | null,
    liveCwds: string[],
    git: GitRun,
    within: Within,
    isLink: IsLink
): Promise<WorktreeInfo> {
    const unreachable = !wt.main && isUnreachable(wt)
    const running = unreachable ? 0 : liveCwds.filter((cwd) => within(cwd, wt.path)).length
    const blank: WorktreeInfo = {
        ...wt,
        unreachable,
        dirty: null,
        untracked: null,
        ignored: null,
        ahead: null,
        running
    }
    if (wt.main || unreachable) return blank
    const status = await git(wt.path, ["status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=normal"])
    if (!status.ok) return blank
    const subs = await populatedSubmodules(wt.path, git)
    // Not knowing whether there are submodules is not knowing the status.
    if (subs === null) return blank
    const parsed = parseStatusIgnored(status.stdout)
    // A link is never content - removal unlinks it and leaves its target - so
    // a junctioned node_modules is not listed as something that would be lost.
    const notLink = (p: string): boolean => !isLink(join(wt.path, p.replace(/\/$/, "")))
    // A detached worktree has no branch name; its HEAD commit is the ref.
    const ref = wt.branch && wt.branch !== "(detached)" ? "refs/heads/" + wt.branch : wt.head
    const ahead = base && ref ? await commitsAhead(repo, ref, base, git) : null
    return {
        ...blank,
        dirty: parsed.dirty,
        untracked: parsed.untracked.filter(notLink),
        ignored: parsed.ignored.filter(notLink),
        ahead,
        ...(subs.length ? { submodules: subs } : {})
    }
}

/** Every worktree of `repo` with the facts removal depends on. */
export async function worktreeReport(
    repo: string,
    liveCwds: string[],
    git: GitRun = realGit,
    within: Within = realWithin,
    isLink: IsLink = realIsLink
): Promise<WorktreeReport> {
    const r = await git(repo, ["worktree", "list", "--porcelain"])
    if (!r.ok) return { ok: false, defaultBranch: null, list: [] }
    const base = await defaultBranch(repo, git)
    const list = await Promise.all(
        parseWorktreeList(r.stdout).map((wt) => describe(repo, wt, base, liveCwds, git, within, isLink))
    )
    return { ok: true, defaultBranch: base, list }
}

/** The folders a size walk may enter: this repo's own non-main, reachable worktrees, from git's list. */
export function sizablePaths(list: Worktree[]): string[] {
    return list.filter((w) => !w.main && !isUnreachable(w)).map((w) => w.path)
}

export interface Deps {
    git?: GitRun
    within?: Within
    isLink?: IsLink
}

/**
 * Find `path` in git's own list of this repo's worktrees, with fresh facts.
 *
 * `path` is an ADDRESS, not an instruction: it selects a row, and removal is
 * handed git's spelling of that row's path. A path that is not one of them -
 * another repo's worktree, any folder at all - matches nothing.
 */
async function freshRow(
    repo: string,
    path: unknown,
    liveCwds: string[],
    d: Deps
): Promise<{ row: WorktreeInfo; base: string | null } | { error: string }> {
    if (typeof path !== "string" || !path) return { error: "No worktree given." }
    const report = await worktreeReport(repo, liveCwds, d.git, d.within, d.isLink)
    if (!report.ok) return { error: "Couldn't read this project's worktrees." }
    const row = report.list.find((w) => sameDir(w.path, path))
    if (!row) return { error: "That folder isn't one of this project's worktrees." }
    return { row, base: report.defaultBranch }
}

/**
 * ONE-CLICK removal: only when nothing would be lost (blockedReason), and
 * never with --force.
 */
export async function removeMergedWorktree(
    repo: string,
    path: unknown,
    liveCwds: () => string[],
    remove: Remover,
    d: Deps = {}
): Promise<{ ok: boolean; error?: string }> {
    const found = await freshRow(repo, path, liveCwds(), d)
    if ("error" in found) return { ok: false, error: found.error }
    const why = blockedReason(found.row, found.base)
    if (why) return { ok: false, error: why }
    return remove(repo, found.row.path, { force: false })
}

/** What main asks the user, and their answer. The dialog is main's, never the renderer's. */
export type AskRemove = (q: { branch: string; path: string; lines: string[] }) => Promise<boolean>

/**
 * CONFIRMED removal: for a worktree one click refuses because it holds work.
 *
 * The renderer only names the row. Main recomputes the facts, refuses the main
 * tree, an unreachable folder and any worktree a terminal is open in no matter
 * what, builds the list of what will be lost from those fresh facts, and asks
 * in its own dialog. --force is passed only when git would otherwise refuse
 * (tracked or untracked changes), and only after the user said yes - a
 * renderer cannot fake that click.
 *
 * The dialog is modal and can sit open for minutes, so a YES is a yes to what
 * it LISTED. Everything is read again after it - panes from a fresh
 * `liveCwds()` (a getter for exactly this reason), git status, untracked and
 * ignored files, commits ahead - and if any of it differs from what was shown,
 * nothing is removed. An agent the Board auto-started in the folder meanwhile,
 * or a file written while the user read, is never deleted on a stale yes.
 */
export async function removeConfirmedWorktree(
    repo: string,
    path: unknown,
    liveCwds: () => string[],
    ask: AskRemove,
    remove: Remover,
    d: Deps = {}
): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> {
    const found = await freshRow(repo, path, liveCwds(), d)
    if ("error" in found) return { ok: false, error: found.error }
    const { row, base } = found
    const why = confirmBlockedReason(row)
    if (why) return { ok: false, error: why }
    const shown = lossLines(row, base)
    const yes = await ask({ branch: row.branch || row.head, path: row.path, lines: shown })
    if (!yes) return { ok: false, cancelled: true }

    const again = await freshRow(repo, row.path, liveCwds(), d)
    if ("error" in again) return { ok: false, error: again.error }
    const whyNow = confirmBlockedReason(again.row)
    if (whyNow) return { ok: false, error: `${whyNow} Nothing was removed.` }
    const changed =
        JSON.stringify(lossLines(again.row, again.base)) !== JSON.stringify(shown) ||
        needsForce(again.row) !== needsForce(row)
    if (changed) return { ok: false, error: "Its contents changed while you were deciding, so nothing was removed. Look again and retry." }
    return remove(repo, again.row.path, { force: needsForce(again.row) })
}
