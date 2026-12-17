import { removeTree } from "./removeTree"
import { git as realGit, type GitRun } from "./worktrees"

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

/** Deletes a folder tree without following links; throws (with `code`) on failure. */
export type RmTree = (path: string) => Promise<void>
const inProcessRm: RmTree = async (path) => removeTree(path)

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
        const st = await git(worktreePath, ["status", "--porcelain", "--untracked-files=normal"])
        if (!st.ok) return { ok: false, error: "Couldn't read its git status, so nothing was removed." }
        if (st.stdout.trim()) return { ok: false, error: "It has changes that appeared just now, so nothing was removed." }
    }
    try {
        await rm(worktreePath)
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? "error"
        return {
            ok: false,
            error: `Couldn't delete every file in it (${code}); part of the folder may already be gone. Close anything using it and try again.`
        }
    }
    // The folder is gone; this only drops git's metadata. `remove` exits 0 for
    // a missing folder; `prune` is the fallback that clears any missing one.
    const r = await git(repo, ["worktree", "remove", ...(opts.force ? ["--force"] : []), worktreePath])
    if (!r.ok) {
        const p = await git(repo, ["worktree", "prune"])
        if (!p.ok) return { ok: false, error: "The folder was deleted, but git still lists it. Run git worktree prune in a terminal." }
    }
    return { ok: true }
}
