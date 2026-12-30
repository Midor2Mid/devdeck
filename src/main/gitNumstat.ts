import { execGit } from "./gitExec"
import { lstat, open } from "fs/promises"
import { join } from "path"
import type { LineStat } from "../shared/lineStat"

/**
 * Line counts for the Changes window: how big each pending change is.
 *
 * Kept apart from changes.ts because it answers a different question (size,
 * not state) and can fail on its own: a count we could not get is reported as
 * unknown, never folded into the file list's own failure.
 */

export type { LineStat }

const OPTS = { timeout: 8000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 } as const
/** git's empty tree: what a repo with no commit yet is diffed against. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
/** Untracked files are counted by reading them; past these, a file is "unknown" rather than slow. */
const MAX_UNTRACKED = 500
const MAX_BYTES = 2 * 1024 * 1024

function git(cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
    return new Promise((resolve) => {
        execGit(args, { cwd, ...OPTS }, (err, stdout) => resolve({ ok: !err, stdout: stdout ?? "" }))
    })
}

/**
 * Parse `git diff --numstat -z`. A plain entry is `add\tdel\tpath\0`; a rename
 * is `add\tdel\t\0old\0new\0` and is keyed by the new path, as git status
 * reports it. `-\t-` is a binary file. Pure.
 */
export function parseNumstatZ(out: string): Record<string, LineStat> {
    const parts = out.split("\0")
    const res: Record<string, LineStat> = {}
    for (let i = 0; i < parts.length; i++) {
        const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(parts[i].replace(/^\n/, ""))
        if (!m) continue
        let path = m[3]
        if (path === "") {
            // Rename: the next two fields are old and new.
            path = parts[i + 2] ?? ""
            i += 2
        }
        if (!path) continue
        res[path] = m[1] === "-" || m[2] === "-" ? "binary" : { add: Number(m[1]), del: Number(m[2]) }
    }
    return res
}

/** Lines in a file's text, or "binary" when a NUL appears in its first 8 KB (git's own test). Pure. */
export function countLines(buf: Buffer): LineStat {
    if (buf.subarray(0, 8000).includes(0)) return "binary"
    if (buf.length === 0) return { add: 0, del: 0 }
    let n = 0
    for (const b of buf) if (b === 10) n++
    // A last line with no newline is still a line.
    if (buf[buf.length - 1] !== 10) n++
    return { add: n, del: 0 }
}

async function untrackedStat(root: string, rel: string): Promise<LineStat> {
    try {
        const full = join(root, rel)
        // lstat: an untracked symlink is counted as nothing rather than followed
        // out of the repo.
        const st = await lstat(full)
        if (!st.isFile() || st.size > MAX_BYTES) return null
        const fh = await open(full, "r")
        try {
            const buf = Buffer.alloc(st.size)
            await fh.read(buf, 0, st.size, 0)
            return countLines(buf)
        } finally {
            await fh.close()
        }
    } catch {
        return null
    }
}

/**
 * Per-file line counts for everything `git status` lists: tracked changes
 * against HEAD (staged and unstaged together, as "Commit all" would commit
 * them), plus untracked files counted as all-added. Paths are repo-relative.
 * Throws when the tracked diff cannot be read at all, so the caller can say
 * "couldn't count" instead of showing zeros.
 */
export async function changeStats(cwd: string): Promise<Record<string, LineStat>> {
    let r = await git(cwd, ["diff", "--numstat", "-z", "HEAD"])
    // No commit yet: HEAD does not resolve, so diff against the empty tree.
    if (!r.ok) r = await git(cwd, ["diff", "--numstat", "-z", EMPTY_TREE])
    if (!r.ok) throw new Error("git diff --numstat failed")
    const stats = parseNumstatZ(r.stdout)

    const top = await git(cwd, ["rev-parse", "--show-toplevel"])
    const others = await git(cwd, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z"])
    if (top.ok && others.ok) {
        const root = top.stdout.trim()
        const paths = others.stdout.split("\0").filter(Boolean)
        const counted = paths.slice(0, MAX_UNTRACKED)
        const lines = await Promise.all(counted.map((p) => untrackedStat(root, p)))
        counted.forEach((p, i) => (stats[p] = lines[i]))
        for (const p of paths.slice(MAX_UNTRACKED)) stats[p] = null
    }
    return stats
}
