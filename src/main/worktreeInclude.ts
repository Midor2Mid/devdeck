import { spawn } from "child_process"
import { constants as FS, promises as fsp } from "fs"
import { dirname, isAbsolute, join, relative } from "path"
import {
    INCLUDE_LIST_MAX_BYTES,
    INCLUDE_MAX_BYTES,
    INCLUDE_MAX_FILES,
    INCLUDE_REPORT_MAX_SKIPPED,
    escapeName,
    formatBytes,
    groupKeyOf,
    literalEntries,
    planBudget,
    type BudgetGroup,
    type IncludeCopied,
    type IncludeReport,
    type IncludeSkipped
} from "../shared/worktreeInclude"

/**
 * Copy the files a repo's `.worktreeinclude` names into a tree DevDeck just
 * created. This is a filesystem boundary: the list is repo content, so anyone
 * who can commit to the repo writes it, and a hostile list must not be able to
 * read outside the source checkout or write outside the new tree.
 *
 * What decides each thing, and why it is not a string check:
 *  - WHICH paths match: git itself (`ls-files --exclude-from`), so the syntax
 *    is gitignore's real one, negations included, and we parse none of it.
 *  - Copy only gitignored files: `git check-ignore`, the same answer
 *    `git status` gives. A tracked file is already in the new tree; an
 *    untracked-but-not-ignored one is work in progress, not config.
 *  - INSIDE the source: `realpath` of every file must be exactly the repo's
 *    real root joined with the path git reported. Git for Windows DOES list
 *    files through a junction (watched: `junc/secret` for a junction to a
 *    folder outside the repo), so a junction or symlink anywhere on the path
 *    resolves elsewhere and the file is refused. The file itself must lstat as
 *    a regular file: a link is never read through.
 *  - INSIDE the new tree: each destination folder is created one level at a
 *    time and lstat'ed, then the parent's realpath is compared the same way.
 *    A tracked symlink in the checked-out tree cannot redirect a write. The
 *    file is created with O_EXCL, so nothing already there - a tracked file, a
 *    dangling link - is overwritten or followed.
 *  - SIZE: the file cap is applied to git's list by count BEFORE any per-file
 *    syscall, so a listed 100k-file folder is refused in milliseconds rather
 *    than vetted for seconds first. The byte cap is decided from lstat sizes
 *    of what is left, and enforced again on the bytes actually read, so a file
 *    that grows while being copied cannot carry the copy past the cap.
 *
 * Residual, stated rather than hidden: between the realpath check and the
 * open, a process that can already write inside the source checkout could
 * swap a folder for a junction. Windows has no O_NOFOLLOW for the path's
 * folders. The opened handle's dev/ino must match the vetted lstat, which
 * refuses any swap that lands on a different file; what remains is a swap
 * that is undone again before the open. That process already owns the repo
 * the list came from.
 *
 * Never throws and never fails tree creation: the tree exists either way, and
 * the report says what it got.
 */

const LIST_NAME = ".worktreeinclude"
const GIT_TIMEOUT_MS = 60_000
const GIT_MAX_OUTPUT = 64 * 1024 * 1024
const CHUNK = 1024 * 1024

interface RunResult {
    code: number | null
    stdout: Buffer
    stderr: string
}

/** git with optional stdin, a timeout and an output cap. Never throws. */
function runGit(cwd: string, args: string[], input?: string): Promise<RunResult> {
    return new Promise((resolve) => {
        let child
        try {
            child = spawn("git", args, { cwd, windowsHide: true })
        } catch (err) {
            resolve({ code: null, stdout: Buffer.alloc(0), stderr: String(err) })
            return
        }
        const out: Buffer[] = []
        let outLen = 0
        let err = ""
        let done = false
        const finish = (r: RunResult): void => {
            if (done) return
            done = true
            clearTimeout(timer)
            resolve(r)
        }
        const timer = setTimeout(() => {
            child.kill()
            finish({ code: null, stdout: Buffer.alloc(0), stderr: "git timed out" })
        }, GIT_TIMEOUT_MS)
        child.stdout.on("data", (d: Buffer) => {
            outLen += d.length
            if (outLen > GIT_MAX_OUTPUT) {
                child.kill()
                finish({ code: null, stdout: Buffer.alloc(0), stderr: "git listed too many paths" })
                return
            }
            out.push(d)
        })
        child.stderr.on("data", (d: Buffer) => {
            if (err.length < 4096) err += d.toString("utf8")
        })
        child.on("error", (e) => finish({ code: null, stdout: Buffer.alloc(0), stderr: String(e) }))
        child.on("close", (code) => finish({ code, stdout: Buffer.concat(out), stderr: err }))
        // A child that exits before reading stdin raises EPIPE here; the close
        // handler still reports its result.
        child.stdin.on("error", () => undefined)
        child.stdin.end(input ?? "")
    })
}

const zsplit = (b: Buffer): string[] => b.toString("utf8").split("\0").filter(Boolean)

/** Windows device names: `join(tree, "NUL")` is the null device, not a file. */
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i

/**
 * A path git reported, accepted only in plain repo-relative form. Git does not
 * produce the rest; this is the backstop for the day something else does.
 * Exported for tests.
 */
export function isPlainRelative(rel: string): boolean {
    if (!rel || rel.includes("\0") || rel.includes("\\") || rel.includes(":")) return false
    if (isAbsolute(rel) || rel.startsWith("/")) return false
    return rel.split("/").every(
        (seg) =>
            seg !== "" &&
            seg !== "." &&
            seg !== ".." &&
            // Windows strips trailing dots and spaces: `a.` and `a` are one file.
            !/[. ]$/.test(seg) &&
            !RESERVED.test(seg)
    )
}

const norm = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p)

/** True when `child` is `root` itself or below it. */
function within(child: string, root: string): boolean {
    const r = relative(root, child)
    return r === "" || (!r.startsWith("..") && !isAbsolute(r))
}

const errCode = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? String(e)

interface Planned {
    rel: string
    size: number
    /** Identity at vetting time; the opened handle must still be this file. */
    dev: number
    ino: number
}

export interface IncludeOptions {
    maxBytes?: number
    maxFiles?: number
}

/**
 * Apply `<srcRoot>/.worktreeinclude` to `destRoot`. `null` when the repo has no
 * such file: the caller behaves exactly as it did before this existed.
 */
export async function applyWorktreeInclude(
    srcRoot: string,
    destRoot: string,
    opts: IncludeOptions = {}
): Promise<IncludeReport | null> {
    const maxBytes = opts.maxBytes ?? INCLUDE_MAX_BYTES
    const maxFiles = opts.maxFiles ?? INCLUDE_MAX_FILES
    const listPath = join(srcRoot, LIST_NAME)

    let listStat
    try {
        listStat = await fsp.lstat(listPath)
    } catch (e) {
        if (errCode(e) === "ENOENT") return null
        return failed(`could not read it (${errCode(e)})`)
    }
    // A list that is itself a link could make git read any file as patterns.
    if (listStat.isSymbolicLink()) return failed("it is a link; DevDeck reads it only as a plain file")
    if (!listStat.isFile()) return failed("it is not a file")
    if (listStat.size > INCLUDE_LIST_MAX_BYTES) {
        return failed(`it is ${formatBytes(listStat.size)}; the limit is ${formatBytes(INCLUDE_LIST_MAX_BYTES)}`)
    }

    try {
        return await apply(srcRoot, destRoot, listPath, maxBytes, maxFiles)
    } catch (e) {
        return failed(`unexpected error (${errCode(e)})`)
    }
}

function failed(why: string): IncludeReport {
    return { copied: [], skipped: [], moreSkipped: 0, error: why }
}

async function apply(
    srcRoot: string,
    destRoot: string,
    listPath: string,
    maxBytes: number,
    maxFiles: number
): Promise<IncludeReport> {
    const srcReal = await fsp.realpath(srcRoot)
    const destReal = await fsp.realpath(destRoot)
    const listText = await fsp.readFile(listPath, "utf8")

    const skipped: IncludeSkipped[] = []
    const skip = (path: string, reason: string): void => {
        skipped.push({ path: escapeName(path), reason })
    }

    // Untracked paths matching the list. `--exclude-from` alone, so .gitignore
    // plays no part in WHICH paths match - only in the gate below.
    const others = await runGit(srcReal, ["ls-files", "-z", "--others", "--ignored", `--exclude-from=${listPath}`])
    if (others.code !== 0) return failed(`git could not list files (${others.stderr.trim() || "no answer"})`)
    const candidates = zsplit(others.stdout)

    // Tracked paths matching the list: already in the new tree, reported so a
    // list entry never silently does nothing.
    const tracked = await runGit(srcReal, ["ls-files", "-z", "--cached", "--ignored", `--exclude-from=${listPath}`])
    const trackedPaths = tracked.code === 0 ? zsplit(tracked.stdout) : []

    // The gitignored gate. Exit 1 means "none of these is ignored" - an
    // answer, not a failure.
    let ignored = new Set<string>()
    if (candidates.length) {
        const ci = await runGit(srcReal, ["check-ignore", "-z", "--stdin"], candidates.join("\0") + "\0")
        if (ci.code !== 0 && ci.code !== 1) {
            return failed(`git could not check what is ignored (${ci.stderr.trim() || "no answer"})`)
        }
        ignored = new Set(zsplit(ci.stdout))
    }

    // The file cap, decided on the CHEAP count before any per-file syscall.
    // lstat + realpath cost ~170 us a file on Windows, so vetting a listed
    // 100k-file node_modules first and refusing it afterwards stalled
    // creation for ~17 s (security review, round 7). Groups are admitted
    // smallest first, exactly as planBudget does for bytes below.
    const byGroup = new Map<string, string[]>()
    for (const rel of candidates) {
        if (!ignored.has(rel)) {
            skip(rel, "not ignored by git; only gitignored files are copied")
            continue
        }
        if (!isPlainRelative(rel)) {
            skip(rel, "unsafe path")
            continue
        }
        const k = groupKeyOf(rel)
        const g = byGroup.get(k)
        if (g) g.push(rel)
        else byGroup.set(k, [rel])
    }
    const countPlan = planBudget(
        [...byGroup].map(([key, rels]) => ({ key, files: rels.length, bytes: 0 })),
        Number.POSITIVE_INFINITY,
        maxFiles
    )
    for (const g of countPlan.refused) {
        const rels = byGroup.get(g.key)!
        skip(
            rels.length === 1 ? rels[0] : g.key + "/",
            `${g.files} file${g.files === 1 ? "" : "s"}: over the ${maxFiles.toLocaleString("en-US")}-file copy limit`
        )
    }
    const toVet = countPlan.accepted.flatMap((g) => byGroup.get(g.key)!)

    // Vet every admitted candidate before any byte moves.
    const planned: Planned[] = []
    for (const rel of toVet) {
        const src = join(srcReal, ...rel.split("/"))
        let st
        try {
            st = await fsp.lstat(src)
        } catch (e) {
            skip(rel, `could not read it (${errCode(e)})`)
            continue
        }
        if (st.isSymbolicLink()) {
            skip(rel, "is a link; links are never followed")
            continue
        }
        if (!st.isFile()) {
            // A nested repository shows up as a folder git did not enter.
            skip(rel, "is a folder git did not list into (a nested repository?)")
            continue
        }
        let real: string
        try {
            real = await fsp.realpath(src)
        } catch (e) {
            skip(rel, `could not resolve it (${errCode(e)})`)
            continue
        }
        if (norm(real) !== norm(src)) {
            skip(rel, "reached through a link to somewhere else; not copied")
            continue
        }
        planned.push({ rel, size: st.size, dev: st.dev, ino: st.ino })
    }

    // Budget by top-level group, whole groups only.
    const groups = new Map<string, Planned[]>()
    for (const p of planned) {
        const k = groupKeyOf(p.rel)
        const g = groups.get(k)
        if (g) g.push(p)
        else groups.set(k, [p])
    }
    const budgetGroups: BudgetGroup[] = [...groups].map(([key, ps]) => ({
        key,
        files: ps.length,
        bytes: ps.reduce((n, p) => n + p.size, 0)
    }))
    const { accepted, refused } = planBudget(budgetGroups, maxBytes, maxFiles)
    for (const g of refused) {
        const label = groups.get(g.key)!.length === 1 ? groups.get(g.key)![0].rel : g.key + "/"
        skip(
            label,
            `${g.files} file${g.files === 1 ? "" : "s"}, ${formatBytes(g.bytes)}: over the ` +
                `${formatBytes(maxBytes)} / ${maxFiles.toLocaleString("en-US")}-file copy limit`
        )
    }

    // Copy.
    const copied: IncludeCopied[] = []
    let budgetLeft = maxBytes
    for (const g of accepted) {
        const ps = groups.get(g.key)!
        let files = 0
        let bytes = 0
        for (const p of ps) {
            const r = await copyOne(srcReal, destReal, p, budgetLeft)
            if (typeof r === "string") {
                skip(p.rel, r)
                continue
            }
            files++
            bytes += r
            budgetLeft -= r
        }
        if (files) copied.push({ path: escapeName(ps.length === 1 ? ps[0].rel : g.key + "/"), files, bytes })
    }

    // Tracked matches, collapsed per top-level group.
    const trackedGroups = new Map<string, number>()
    for (const rel of trackedPaths) trackedGroups.set(groupKeyOf(rel), (trackedGroups.get(groupKeyOf(rel)) ?? 0) + 1)
    for (const [k, n] of trackedGroups) {
        const one = n === 1 ? trackedPaths.find((r) => groupKeyOf(r) === k)! : `${k}/ (${n} files)`
        skip(one, "tracked by git; not copied (the checkout brings committed files)")
    }

    // List entries that named one exact path and matched nothing at all.
    const seen = (lit: string): boolean =>
        [...candidates, ...trackedPaths].some((rel) => rel === lit || rel.startsWith(lit + "/"))
    for (const lit of literalEntries(listText)) {
        if (!seen(lit)) skip(lit, "not found in the source checkout")
    }

    return {
        copied,
        skipped: skipped.slice(0, INCLUDE_REPORT_MAX_SKIPPED),
        moreSkipped: Math.max(0, skipped.length - INCLUDE_REPORT_MAX_SKIPPED)
    }
}

/**
 * Make each missing folder of `rel`'s parent under `destReal`, refusing any
 * existing level that is a link or not a folder. Returns an error string or null.
 */
async function makeParents(destReal: string, rel: string): Promise<string | null> {
    const segs = rel.split("/").slice(0, -1)
    let cur = destReal
    for (const seg of segs) {
        cur = join(cur, seg)
        let st
        try {
            st = await fsp.lstat(cur)
        } catch (e) {
            if (errCode(e) !== "ENOENT") return `could not check ${seg} in the new tree (${errCode(e)})`
            try {
                await fsp.mkdir(cur)
            } catch (e2) {
                if (errCode(e2) !== "EEXIST") return `could not create ${seg} in the new tree (${errCode(e2)})`
            }
            st = await fsp.lstat(cur)
        }
        if (st.isSymbolicLink()) return `the new tree has a link at ${seg}; not written through`
        if (!st.isDirectory()) return `the new tree has a file at ${seg}`
    }
    return null
}

/** Copy one vetted file. Returns bytes written, or why it was skipped. */
async function copyOne(srcReal: string, destReal: string, p: Planned, budgetLeft: number): Promise<number | string> {
    const rel = p.rel
    const src = join(srcReal, ...rel.split("/"))
    const dest = join(destReal, ...rel.split("/"))
    if (!within(dest, destReal) || dest === destReal) return "would land outside the new tree"

    const parentErr = await makeParents(destReal, rel)
    if (parentErr) return parentErr
    // Belt to makeParents' braces: the folder actually written into resolves
    // to exactly where we meant.
    try {
        const parentReal = await fsp.realpath(dirname(dest))
        if (norm(parentReal) !== norm(dirname(dest)) || !within(parentReal, destReal)) {
            return "the new tree's folder resolves elsewhere; not written"
        }
    } catch (e) {
        return `could not resolve the destination (${errCode(e)})`
    }

    let inFh: fsp.FileHandle | undefined
    let outFh: fsp.FileHandle | undefined
    let created = false
    try {
        inFh = await fsp.open(src, FS.O_RDONLY)
        const st = await inFh.stat()
        if (!st.isFile()) return "is no longer a plain file"
        // A file swapped for another (or for a link's target) between the
        // vetting lstat and this open has a different identity. Narrows the
        // race to nothing for a swapped FILE; a swapped parent FOLDER that
        // leads to a different file is caught the same way.
        if (st.dev !== p.dev || st.ino !== p.ino) return "changed while being copied; not copied"
        try {
            // O_EXCL: never overwrite, never follow whatever is already there.
            outFh = await fsp.open(dest, FS.O_WRONLY | FS.O_CREAT | FS.O_EXCL, st.mode & 0o777)
        } catch (e) {
            if (errCode(e) === "EEXIST") return "already exists in the new tree; left as is"
            throw e
        }
        created = true
        const buf = Buffer.allocUnsafe(CHUNK)
        let total = 0
        for (;;) {
            const { bytesRead } = await inFh.read(buf, 0, CHUNK, null)
            if (bytesRead === 0) break
            total += bytesRead
            if (total > budgetLeft) {
                await outFh.close()
                outFh = undefined
                await fsp.unlink(dest).catch(() => undefined)
                created = false
                return "grew past the copy limit while being copied; removed"
            }
            await outFh.write(buf, 0, bytesRead)
        }
        await outFh.close()
        outFh = undefined
        return total
    } catch (e) {
        if (outFh) await outFh.close().catch(() => undefined)
        outFh = undefined
        // A half-written file would read as copied; remove it.
        if (created) await fsp.unlink(dest).catch(() => undefined)
        return `copy failed (${errCode(e)})`
    } finally {
        if (inFh) await inFh.close().catch(() => undefined)
        if (outFh) await outFh.close().catch(() => undefined)
    }
}

