import { lstatSync, rmdirSync, unlinkSync } from "fs"
import { git as realGit, type GitRun } from "./worktrees"

/**
 * The ONE place a worktree folder is deleted.
 *
 * Git for Windows' recursive delete walks into a junction and deletes what it
 * points at. A worktree whose node_modules is a junction to the main checkout's
 * (every worktree this project's own loop creates) took the main checkout's
 * node_modules with it on a single click. So before git runs, every link in the
 * tree - junction or symlink, anywhere - is removed as a link, the target left
 * alone, and verified gone. If any link can't be found or removed with
 * certainty, nothing is handed to git.
 */

/** Every link under a root, or `complete: false` when the walk could not see everything. */
export type LinkWalk = (root: string) => Promise<{ links: string[]; complete: boolean } | undefined>

/** The fs calls unlinking makes - injectable so a refusal path is testable. */
export interface LinkFs {
    lstatSync: typeof lstatSync
    unlinkSync: typeof unlinkSync
    rmdirSync: typeof rmdirSync
}
const realFs: LinkFs = { lstatSync, unlinkSync, rmdirSync }

const isLink = (fs: LinkFs, p: string): boolean | null => {
    try {
        return fs.lstatSync(p).isSymbolicLink()
    } catch (err) {
        return (err as NodeJS.ErrnoException).code === "ENOENT" ? false : null
    }
}

const gone = (fs: LinkFs, p: string): boolean => {
    try {
        fs.lstatSync(p)
        return false
    } catch (err) {
        return (err as NodeJS.ErrnoException).code === "ENOENT"
    }
}

/**
 * Remove one link without touching its target.
 *
 * `unlink` first: libuv removes a junction or a directory symlink as the
 * reparse point it is. `rmdir` is the fallback for a directory link unlink
 * refused; on a link, RemoveDirectory removes the link itself and never
 * recurses. Neither call can delete a target's contents - only `rm -r`
 * style recursion can, and nothing here recurses.
 */
function unlinkOne(fs: LinkFs, p: string): boolean {
    // Re-checked at the moment of removal: a path that stopped being a link
    // since the walk is a real folder now, and must not be touched.
    if (isLink(fs, p) !== true) return false
    try {
        fs.unlinkSync(p)
    } catch {
        try {
            fs.rmdirSync(p)
        } catch {
            return false
        }
    }
    return gone(fs, p)
}

/** Unlink every link under `root`, deepest first. Refuses on the first doubt. */
export async function unlinkAll(
    root: string,
    walk: LinkWalk,
    fs: LinkFs = realFs
): Promise<{ ok: true; unlinked: string[] } | { ok: false; error: string }> {
    const found = await walk(root)
    if (!found || !found.complete) {
        return {
            ok: false,
            error: "Couldn't check every folder in it for links, so it wasn't removed. Remove it from a terminal instead."
        }
    }
    const unlinked: string[] = []
    for (const link of [...found.links].sort((a, b) => b.length - a.length)) {
        if (!unlinkOne(fs, link)) {
            const before = unlinked.length ? ` ${unlinked.length} other link(s) were already unlinked; their targets are untouched.` : ""
            return { ok: false, error: `Couldn't safely unlink ${link}, so nothing was deleted.${before}` }
        }
        unlinked.push(link)
    }
    return { ok: true, unlinked }
}

/**
 * Unlink the tree's links, then `git worktree remove`. `force` is decided by
 * the caller's rules (worktreeRules.needsForce) after a confirm; the one-click
 * path never sets it. `worktreePath` is always git's own spelling of a row from
 * `git worktree list`, never a string from the renderer.
 */
export async function removeWorktreeFolder(
    repo: string,
    worktreePath: string,
    opts: { force: boolean },
    walk: LinkWalk,
    git: GitRun = realGit,
    fs: LinkFs = realFs
): Promise<{ ok: boolean; error?: string }> {
    const links = await unlinkAll(worktreePath, walk, fs)
    if (!links.ok) return { ok: false, error: links.error }
    const r = await git(repo, ["worktree", "remove", ...(opts.force ? ["--force"] : []), worktreePath])
    if (!r.ok) {
        const note = links.unlinked.length ? " Its linked folders had already been unlinked; their targets are untouched." : ""
        return { ok: false, error: (r.stderr.trim() || "git worktree remove failed") + note }
    }
    return { ok: true }
}
