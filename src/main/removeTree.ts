import { chmodSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from "fs"
import { join } from "path"

/**
 * Delete a folder tree WITHOUT EVER FOLLOWING A LINK. Hand-written on purpose.
 *
 * Neither obvious tool is safe on Windows:
 *  - `git worktree remove`: Git for Windows' recursive delete walks into a
 *    junction and deletes the target's contents.
 *  - Node's `fs.rmSync(p, { recursive: true })`: safe on Node 22, NOT on the
 *    Node 24 inside Electron 43 - its rewritten remove follows junctions too.
 *    Watched: a test of rmSync passed under vitest (Node 22) while the app
 *    wiped a junction target with it. tests/removeTree.test.ts now runs the
 *    check under Electron's own Node as well.
 *
 * Here every entry is lstat'ed at the moment it is deleted. A link (junction
 * or symlink) is removed as the link itself and never entered, so a link that
 * appears at any point during the delete is still only a link. A directory is
 * re-checked after it is listed - same identity, still not a link - before
 * its children are touched, which narrows a swap-a-folder-for-a-junction race
 * to the instant between that check and each child's own lstat.
 */

function unlinkLink(p: string): void {
    // libuv removes a junction / directory symlink as the reparse point; rmdir
    // is the fallback. Neither recurses.
    try {
        unlinkSync(p)
    } catch {
        rmdirSync(p)
    }
}

function unlinkFile(p: string): void {
    try {
        unlinkSync(p)
    } catch (err) {
        // A read-only file (common under node_modules) refuses unlink on Windows.
        if ((err as NodeJS.ErrnoException).code !== "EPERM") throw err
        chmodSync(p, 0o666)
        unlinkSync(p)
    }
}

/** Remove `root` and everything under it, links removed as links. Throws on the first failure. */
export function removeTree(root: string): void {
    const st = lstatSync(root)
    if (st.isSymbolicLink()) return unlinkLink(root)
    if (!st.isDirectory()) return unlinkFile(root)
    const names = readdirSync(root)
    // Listed through what we believed was a real folder: confirm it still is
    // the same one before deleting anything the listing named.
    const again = lstatSync(root)
    if (again.isSymbolicLink() || !again.isDirectory() || again.ino !== st.ino || again.dev !== st.dev) {
        throw Object.assign(new Error(`${root} changed while it was being deleted`), { code: "ECHANGED" })
    }
    for (const name of names) removeTree(join(root, name))
    rmdirSync(root)
}
