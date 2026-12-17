import { lstatSync, readdirSync } from "fs"
import { join } from "path"

/**
 * Disk use of one folder, walked synchronously. Runs inside a worker thread
 * (dirSizeWorker.ts), never on main's event loop - a worktree with its own
 * node_modules is hundreds of thousands of files, and a sync walk there would
 * freeze every terminal for seconds.
 */
export interface DirSize {
    bytes: number
    files: number
    /**
     * True when the walk stopped at `limit` entries or skipped a folder it could
     * not read. The number is then a floor, and the UI says "at least".
     */
    partial: boolean
}

/**
 * Sum file sizes under `root`.
 *
 * Links are never followed, junctions included (Node reports a Windows
 * junction as a symbolic link): a worktree whose node_modules is a junction to
 * the main checkout would otherwise be billed the whole main checkout, and a
 * link cycle would never end. The link's own few bytes are not counted either.
 */
export function dirSize(root: string, limit = 400_000): DirSize {
    let bytes = 0
    let files = 0
    let seen = 0
    let partial = false
    const stack = [root]
    while (stack.length) {
        const dir = stack.pop()!
        let entries
        try {
            entries = readdirSync(dir, { withFileTypes: true })
        } catch {
            partial = true
            continue
        }
        for (const e of entries) {
            if (++seen > limit) return { bytes, files, partial: true }
            if (e.isSymbolicLink()) continue
            const full = join(dir, e.name)
            if (e.isDirectory()) {
                stack.push(full)
            } else if (e.isFile()) {
                try {
                    bytes += lstatSync(full).size
                    files++
                } catch {
                    partial = true
                }
            }
        }
    }
    return { bytes, files, partial }
}

