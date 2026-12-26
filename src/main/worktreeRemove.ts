import { lstatSync } from "fs"
import { join } from "path"
import { removeTree } from "./removeTree"
import { parseStatusIgnored, populatedSubmodules } from "./worktreeHousekeeping"
import { git as realGit, parseWorktreeList, type GitRun } from "./worktrees"
import { sameDir } from "../shared/paths"

/**
 * The ONE place a worktree folder is deleted.
 *
 * Git never does the delete: Git for Windows' recursive delete walks into a
 * junction and deletes what it points at - a worktree whose node_modules was a
 * junction to the main checkout's took the main checkout's node_modules with
 * it on a single click. Node's `rmSync(…, { recursive: true })` is NOT the
 * fix either: on the Node 24 inside Electron it follows junctions too (it was
 * watched wiping a target in the app while a Node 22 test of it passed).
 *
 * So the folder is deleted by `removeTree`, which lstats every entry at the
 * moment it deletes it and removes a link as the link, never entering it; a
 * link created at any point during the delete is still only a link. The app
 * runs it in a worker thread. Only then is git asked to drop its record of
 * the worktree, which for a folder that no longer exists touches nothing on
 * disk. There is no pre-walk and so no entry cap.
 */

/** Is this path a link? Unreadable reads as "not a link", so it refuses one-click. */
const isLink = (p: string): boolean => {
    try {
        return lstatSync(p).isSymbolicLink()
    } catch {
        return false
    }
}

/** Deletes a folder tree without following links; throws (with `code`) on failure. */
export type RmTree = (path: string) => Promise<void>
const inProcessRm: RmTree = async (path) => removeTree(path, [".git"])

/**
 * Delete the worktree folder, then clear git's record of it.
 *
 * `force` is decided by the caller's rules after a confirm; the one-click path
 * never sets it. Without it, git status is read once more immediately before
 * the delete and anything tracked or untracked refuses - that was git's own
 * second lock when git did the delete, and it is kept here. `worktreePath` is
 * always git's own spelling of a row from `git worktree list`, never a string
 * from the renderer.
 */
export async function removeWorktreeFolder(
    repo: string,
    worktreePath: string,
    opts: { force: boolean },
    git: GitRun = realGit,
    rm: RmTree = inProcessRm
): Promise<{ ok: boolean; error?: string }> {
    if (!opts.force) {
        // The one-click rule is "nothing would be lost", ignored files
        // included - re-read at the last moment, so a build output or a fresh
        // .env written since the report refuses too. Links are not content.
        const st = await git(worktreePath, ["status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=normal"])
        if (!st.ok) return { ok: false, error: "Couldn't read its git status, so nothing was removed." }
        const parsed = parseStatusIgnored(st.stdout)
        const real = [...parsed.untracked, ...parsed.ignored].filter((p) => !isLink(join(worktreePath, p.replace(/\/$/, ""))))
        if (parsed.dirty > 0 || real.length > 0) {
            return { ok: false, error: "Files appeared in it just now, so nothing was removed. Look again and retry." }
        }
        // Status cannot see inside submodules (--ignore-submodules=dirty), so
        // a populated one is unknown work, and one click never deletes it.
        const subs = await populatedSubmodules(worktreePath, git)
        if (subs === null) return { ok: false, error: "Couldn't list its submodules, so nothing was removed." }
        if (subs.length) {
            return { ok: false, error: `It has submodules (${subs.join(", ")}) DevDeck can't check, so nothing was removed.` }
        }
    }
    try {
        await rm(worktreePath)
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? "error"
        const busy = code === "EBUSY" || code === "EPERM" || code === "EACCES"
        // `.git` is deleted last, so a part-way failure leaves a worktree git
        // still lists - the retry this message offers really works.
        return {
            ok: false,
            error: busy
                ? `A file in it is in use by another program (${code}), so it was only partly deleted. Close that program and remove it again.`
                : `Couldn't delete every file in it (${code}), so it was only partly deleted. Remove it again to finish.`
        }
    }
    // The folder is gone; this only drops git's record of THIS worktree, and
    // `remove` exits 0 for a missing folder. No stronger retry: locked
    // worktrees are refused before the delete (worktreeRules), and a repo-wide
    // prune would drop other worktrees' records. Then confirm it is really no
    // longer listed.
    await git(repo, ["worktree", "remove", ...(opts.force ? ["--force"] : []), worktreePath])
    const list = await git(repo, ["worktree", "list", "--porcelain"])
    const still = !list.ok || parseWorktreeList(list.stdout).some((w) => sameDir(w.path, worktreePath))
    if (still) {
        return { ok: false, error: "The folder was deleted, but git still lists the worktree. Run git worktree prune in a terminal." }
    }
    return { ok: true }
}
