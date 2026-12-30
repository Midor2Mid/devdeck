import { execGit } from "./gitExec"
import { lstat } from "fs/promises"
import { createReadStream } from "fs"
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
const MAX_BYTES = 1024 * 1024
/**
 * Files read at once. 500 files read whole and all at once held up to ~1 GB in
 * main; streamed eight at a time it is eight read buffers.
 */
const READ_CONCURRENCY = 8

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

/**
 * `\n` bytes in `buf`. indexOf scans natively; a per-byte for...of over 13 MB
 * of untracked text took 2-3x as long and held main's event loop up to 147 ms.
 */
function newlines(buf: Buffer): number {
    let n = 0
    for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++
    return n
}

/** Lines in a file's text, or "binary" when a NUL appears in its first 8 KB (git's own test). Pure. */
export function countLines(buf: Buffer): LineStat {
    if (buf.subarray(0, 8000).includes(0)) return "binary"
    if (buf.length === 0) return { add: 0, del: 0 }
    let n = newlines(buf)
    // A last line with no newline is still a line.
    if (buf[buf.length - 1] !== 10) n++
    return { add: n, del: 0 }
}

/**
 * The same answer as countLines, from a stream of chunks, so a file is never
 * held whole. Binary is decided on the first 8 KB, as countLines does.
 */
export async function countLinesStream(chunks: AsyncIterable<Buffer>): Promise<LineStat> {
    let head = 0
    let n = 0
    let last = -1
    for await (const chunk of chunks) {
        if (head < 8000) {
            if (chunk.subarray(0, 8000 - head).includes(0)) return "binary"
            head += chunk.length
        }
        n += newlines(chunk)
        if (chunk.length) last = chunk[chunk.length - 1]
    }
    if (last === -1) return { add: 0, del: 0 }
    // A last line with no newline is still a line.
    if (last !== 10) n++
    return { add: n, del: 0 }
}

/** `fn` over `items`, at most `limit` running at once, results in input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length)
    let next = 0
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const i = next++
            out[i] = await fn(items[i])
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
    return out
}

async function untrackedStat(root: string, rel: string): Promise<LineStat> {
    try {
        const full = join(root, rel)
        // lstat: an untracked symlink is counted as nothing rather than followed
        // out of the repo.
        const st = await lstat(full)
        if (!st.isFile() || st.size > MAX_BYTES) return null
        return await countLinesStream(createReadStream(full))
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
    // `--` ends the revisions: a tracked file named HEAD made "HEAD" ambiguous,
    // the diff failed, and the fallback below counted every file as all-added.
    let r = await git(cwd, ["diff", "--numstat", "-z", "HEAD", "--"])
    if (!r.ok) {
        // Only "no commit yet" earns the empty tree. Any other failure (a lock,
        // a timeout) is a count we did not get, and saying so beats a diff
        // against nothing that calls the whole repo new.
        const head = await git(cwd, ["rev-parse", "--verify", "-q", "HEAD"])
        if (head.ok) throw new Error("git diff --numstat failed")
        r = await git(cwd, ["diff", "--numstat", "-z", EMPTY_TREE, "--"])
    }
    if (!r.ok) throw new Error("git diff --numstat failed")
    const stats = parseNumstatZ(r.stdout)

    const top = await git(cwd, ["rev-parse", "--show-toplevel"])
    if (!top.ok) return stats
    const root = top.stdout.trim()
    // From the root: ls-files lists only below its cwd, so a project that is a
    // subfolder of a repo lost the untracked files status reports beside it.
    const others = await git(root, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z"])
    if (others.ok) {
        const paths = others.stdout.split("\0").filter(Boolean)
        const counted = paths.slice(0, MAX_UNTRACKED)
        const lines = await mapLimit(counted, READ_CONCURRENCY, (p) => untrackedStat(root, p))
        counted.forEach((p, i) => (stats[p] = lines[i]))
        for (const p of paths.slice(MAX_UNTRACKED)) stats[p] = null
    }
    return stats
}
