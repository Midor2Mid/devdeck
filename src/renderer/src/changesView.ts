// How the Changes window and the editor's file tree present git's facts, kept
// out of the components so they are testable without a renderer.
import type { DiffRow } from "./diffComments"
import { normDir, sameDir } from "../../shared/paths"
import type { LineStat } from "../../shared/lineStat"

/**
 * git's file-section header: the plumbing above the first hunk that names the
 * blobs and modes. The file is already named in the diff bar, so these rows
 * repeat it in git's own notation. Rename/copy lines and "Binary files ...
 * differ" are kept - they say something the bar does not.
 */
const HEADER = /^(diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- |\+\+\+ |new file mode |deleted file mode |old mode |new mode |similarity index )/

/**
 * True for a header row the diff view hides. Only `meta` rows qualify, so a
 * removed line whose text starts with "--- " inside a hunk is never one.
 * The row stays in the parsed array (comments cite rows by index); only its
 * line is not drawn.
 */
export function isDiffHeader(row: DiffRow): boolean {
    return row.kind === "meta" && HEADER.test(row.text)
}

/** Digits the line-number gutter needs: the widest number in either column, at least 2. */
export function gutterDigits(rows: readonly DiffRow[]): number {
    let max = 0
    for (const r of rows) max = Math.max(max, r.oldLine ?? 0, r.newLine ?? 0)
    return Math.max(2, String(max).length)
}

/**
 * The word a changed file is shown with. Porcelain codes (`M`, `??`) were the
 * only marker, and `??` means nothing to someone who has not read git's man
 * page. Untracked and added both read "new": whether git tracks it yet is the
 * staged dot's job, not this word's.
 */
export function changeWord(label: string): string {
    switch (label) {
        case "Untracked":
        case "Added":
            return "new"
        case "Modified":
            return "modified"
        case "Deleted":
            return "deleted"
        case "Renamed":
            return "renamed"
        case "Copied":
            return "copied"
        default:
            return "changed"
    }
}

/** One letter for the file tree's narrow column: M, N (new), D, R, C or a dot. */
export function changeLetter(label: string): string {
    const w = changeWord(label)
    return w === "changed" ? "•" : w[0].toUpperCase()
}

/**
 * A repo-relative change path keyed for lookup against the tree's own paths:
 * normDir's spelling (forward slashes, lower case: Windows-first).
 * A renamed entry's "old -> new" keeps the new side.
 */
export function changeKey(path: string): string {
    const arrow = path.lastIndexOf(" -> ")
    const p = arrow >= 0 ? path.slice(arrow + 4) : path
    return normDir(p)
}

/**
 * `path` relative to the project root with forward slashes and its own case
 * (what an `@path` reference wants), or undefined when it is not under the root.
 *
 * Compared case-folded with either separator, not as typed: a project stored
 * as `C:/proj` while `fs.readDir` hands back `C:\\proj\\src` matched nothing,
 * so the tree showed no markers and no warning for a repo with changes. The
 * separator check keeps `C:/proj-2/x` from reading as inside `C:/proj`.
 */
export function relPath(projectPath: string, path: string): string | undefined {
    const root = projectPath.replace(/\\/g, "/").replace(/\/+$/, "")
    const p = path.replace(/\\/g, "/").replace(/\/+$/, "")
    if (!root) return undefined
    // Sliced, then folded: lower-casing can change a string's length.
    if (p.slice(0, root.length).toLowerCase() !== root.toLowerCase()) return undefined
    if (p.length === root.length) return ""
    if (p[root.length] !== "/") return undefined
    return p.slice(root.length + 1)
}

/** `relPath` as a change key, for lookups against git's paths. */
export function relKey(projectPath: string, path: string): string | undefined {
    const rel = relPath(projectPath, path)
    return rel === undefined ? undefined : changeKey(rel)
}

/**
 * The change label for a tree entry, or undefined when git reports none.
 * `rel` is the entry's path relative to the repo root. A directory git
 * reports whole (`?? build/`) marks everything under it.
 */
export function changeFor(byKey: ReadonlyMap<string, string>, rel: string): string | undefined {
    let k = changeKey(rel)
    const hit = byKey.get(k)
    if (hit) return hit
    // Walk up: an untracked directory is one porcelain row for all it holds.
    for (let i = k.lastIndexOf("/"); i > 0; i = k.lastIndexOf("/")) {
        k = k.slice(0, i)
        const up = byKey.get(k)
        if (up === "Untracked") return up
    }
    return undefined
}

/** Every directory (repo-relative key) that holds a changed path, for the collapsed-tree dot. */
export function changedDirs(keys: Iterable<string>): Set<string> {
    const out = new Set<string>()
    for (const k of keys) {
        for (let i = k.lastIndexOf("/"); i > 0; i = k.lastIndexOf("/", i - 1)) {
            const d = k.slice(0, i)
            if (out.has(d)) break
            out.add(d)
        }
    }
    return out
}

/**
 * True when git's refusal means "this folder is not a repository" - a plain
 * folder has no status to show, which is a different fact from a read that
 * failed in a repo (a held index.lock, a timeout) and must not render as one.
 */
export function isNotARepo(message: string): boolean {
    return /not a git repository/i.test(message)
}

/**
 * Rows the Changes diff mounts at first, and how many more each "Show more"
 * adds. Measured (perf-2027-01-03): mounting is linear at ~0.06 ms per row, so
 * a 10,001-row diff took 0.9-1.1 s to open with two 290-390 ms long tasks,
 * while 2,001 rows opened in ~0.22 s with no long task over ~75 ms.
 */
export const DIFF_ROW_CAP = 2000
export const DIFF_ROW_STEP = 2000
/** A remainder this small is drawn rather than cut off behind a button. */
export const DIFF_ROW_SLACK = 500

/** What the diff mounts: rows [0, shown), and the lines beyond it it is not drawing. */
export interface DiffSlice {
    shown: number
    /** Visible lines past the cut; hidden git headers are not counted, they are never drawn. */
    hiddenLines: number
}

/**
 * The prefix of `rows` to mount under a cap of `cap` rows, widened so that
 * every row in `mustShow` (rows a queued comment ends on, the range being
 * composed) is mounted: a comment is never cut off from the line it cites.
 */
export function sliceDiffRows(rows: readonly DiffRow[], cap: number, mustShow: Iterable<number> = []): DiffSlice {
    let shown = Math.min(rows.length, Math.max(0, Math.floor(cap)))
    for (const i of mustShow) if (Number.isInteger(i) && i >= shown && i < rows.length) shown = i + 1
    let hiddenLines = 0
    for (let i = shown; i < rows.length; i++) if (!isDiffHeader(rows[i])) hiddenLines++
    // A cut that leaves only a few lines behind is no cut: a 2,005-row diff
    // ending on "5 more lines not shown" costs a click to save ~0.3 ms a row.
    // This also covers a remainder of hidden headers only ("0 more lines").
    if (hiddenLines <= DIFF_ROW_SLACK) return { shown: rows.length, hiddenLines: 0 }
    return { shown, hiddenLines }
}

/**
 * Files the Changes list mounts at first, how many each "Show more" adds, and
 * a remainder small enough to draw rather than cut. Measured (perf-2027-01-05):
 * every row mounted, 2,959 files opened as 22.5k DOM nodes, +80-89 MB renderer
 * and long tasks to 385 ms; ~7.6 nodes a row, so 300 rows are ~2.3k.
 */
export const CHANGE_ROW_CAP = 300
export const CHANGE_ROW_STEP = 500
export const CHANGE_ROW_SLACK = 100

/** Rows drawn on each side of a selection past the cut. */
export const CHANGE_ROW_WINDOW = 25

/**
 * What the Changes list mounts: files [0, head), and, when the selection lies
 * past that, files [from, to) around it, with `gap` undrawn files between.
 */
export interface ChangeSlice {
    head: number
    window: { from: number; to: number } | null
    /** Files between the head and the window; 0 when they meet or there is no window. */
    gap: number
    /** Every file not drawn: the gap plus the tail after the last drawn row. */
    hidden: number
    /** Staged files not drawn: the commit button counts them, so the cut must say so. */
    hiddenStaged: number
}

/**
 * The rows of `files` to mount under `cap`. A selection past the cap (Down
 * across the cut, End) draws a window of CHANGE_ROW_WINDOW rows each side of
 * it rather than every row up to it: End on 2,959 files had mounted them all,
 * the 22.5k nodes the cap exists to prevent. Pure.
 */
export function sliceChangeRows(files: readonly { staged: boolean }[], cap: number, selIndex = -1): ChangeSlice {
    const n = files.length
    let head = Math.min(n, Math.max(0, Math.floor(cap)))
    if (n - head <= CHANGE_ROW_SLACK) head = n
    let window: ChangeSlice["window"] = null
    if (Number.isInteger(selIndex) && selIndex >= head && selIndex < n) {
        let from = Math.max(head, selIndex - CHANGE_ROW_WINDOW)
        let to = Math.min(n, selIndex + CHANGE_ROW_WINDOW + 1)
        // A gap or tail no bigger than a window is drawn rather than marked.
        if (from - head <= CHANGE_ROW_WINDOW) from = head
        if (n - to <= CHANGE_ROW_WINDOW) to = n
        window = { from, to }
    }
    const drawnTo = window ? window.to : head
    const gap = window ? window.from - head : 0
    let hiddenStaged = 0
    for (let i = head; i < n; i++) {
        const undrawn = i >= drawnTo || (window !== null && i < window.from)
        if (undrawn && files[i].staged) hiddenStaged++
    }
    return { head, window, gap, hidden: gap + (n - drawnTo), hiddenStaged }
}

/** The file indices to mount, in order, with a `gap` entry where undrawn files sit between. Pure. */
export function changeRowPlan(slice: ChangeSlice): ({ index: number } | { gap: number })[] {
    const out: ({ index: number } | { gap: number })[] = []
    for (let i = 0; i < slice.head; i++) out.push({ index: i })
    if (slice.window) {
        if (slice.gap > 0) out.push({ gap: slice.gap })
        for (let i = slice.window.from; i < slice.window.to; i++) out.push({ index: i })
    }
    return out
}

/** A change path as the list draws it: the directory gives way, the file name holds. Pure. */
export function splitChangePath(path: string): { dir: string; base: string } {
    const slash = path.replace(/\/+$/, "").lastIndexOf("/")
    return slash < 0 ? { dir: "", base: path } : { dir: path.slice(0, slash + 1), base: path.slice(slash + 1) }
}

/**
 * The word beside a row, or "" for `modified`: 18 of 21 rows said the same
 * word, and it cost the file name its room. The commonest state is the
 * unmarked one; new / deleted / renamed keep the word (and its tint).
 */
export function changeTag(label: string): string {
    const w = changeWord(label)
    return w === "modified" ? "" : w
}

export type { LineStat }

/**
 * One row's size. `stats` undefined = not read yet (nothing shown), null = the
 * read failed (nothing per row; the head says so once). A file the read did
 * not cover, or one it could not count, says "?" - a blank there would read
 * as "no lines changed".
 */
export function rowStat(
    stats: Readonly<Record<string, LineStat>> | null | undefined,
    path: string
): { text: string; tip: string } | null {
    if (!stats) return null
    const s = stats[path]
    if (s === undefined || s === null) return { text: "?", tip: "Couldn't count this file's lines" }
    if (s === "binary") return { text: "binary", tip: "Binary file - no line count" }
    return { text: `+${s.add} −${s.del}`, tip: `${s.add} line${s.add === 1 ? "" : "s"} added, ${s.del} removed` }
}

/**
 * The head's summary: "21 files · +137 −22". The total sums only what was
 * counted, and says so when anything was not - a total over a partial count
 * must not read as the whole.
 */
export function changesTotal(
    paths: readonly string[],
    stats: Readonly<Record<string, LineStat>> | null | undefined
): { text: string; tip?: string } {
    const n = paths.length
    const files = `${n} file${n === 1 ? "" : "s"}`
    if (stats === undefined) return { text: files }
    if (stats === null) return { text: `${files} · lines not counted`, tip: "git couldn't count the changed lines" }
    let add = 0
    let del = 0
    let uncounted = 0
    for (const p of paths) {
        const s = stats[p]
        if (s && s !== "binary") {
            add += s.add
            del += s.del
        } else if (s !== "binary") uncounted++
    }
    const sum = `${files} · +${add} −${del}`
    if (!uncounted) return { text: sum }
    return { text: sum + " · some not counted", tip: `${uncounted} file${uncounted === 1 ? "" : "s"} could not be counted` }
}

/** The one refusal whose fix is in reach: the message box beside the button. */
export const NEEDS_MESSAGE = "Type a commit message first"

/**
 * How a click on a refused (aria-disabled) action answers, per DESIGN.md's
 * "the click answers for itself": when the fix is a field on screen, go to it;
 * otherwise say the reason, since a click that does nothing reads as broken.
 * null = not refused. Pure.
 */
export function refusalAnswer(reason: string | null): "focus" | "toast" | null {
    if (!reason) return null
    return reason === NEEDS_MESSAGE ? "focus" : "toast"
}

/**
 * The Changes window's target once a project's folder has been located: the
 * same window, now on the folder that exists. A target on any other folder is
 * left alone (same object back, so the store does not see a change). Pure.
 */
export function retargetChanges<T extends { cwd: string }>(target: T | null, oldPath: string, newPath: string): T | null {
    if (!target || !sameDir(target.cwd, oldPath)) return target
    return { ...target, cwd: newPath }
}

/**
 * Why each Changes action is off, or null when it is on. One predicate per
 * control so its tip and its guard cannot drift (DESIGN.md, Disabled
 * controls). An unread tree (`files === null`) gates nothing: the agents and
 * the commit read the tree themselves.
 */
export function changesGate(args: {
    folderMissing: boolean
    files: readonly unknown[] | null
    msg: string
    busy: boolean
}): { ai: string | null; commit: string | null } {
    if (args.folderMissing) {
        const r = "The project's folder isn't there - Locate it first"
        return { ai: r, commit: r }
    }
    const clean = args.files !== null && args.files.length === 0
    const ai = clean ? "Nothing to review - the working tree is clean" : null
    const commit = clean
        ? "Nothing to commit - the working tree is clean"
        : args.busy
          ? "Wait for the last git action to finish"
          : !args.msg.trim()
            ? "Type a commit message first"
            : null
    return { ai, commit }
}
