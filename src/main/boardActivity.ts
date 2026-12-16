import { promises as fsp, type Stats } from "fs"
import { homedir } from "os"
import { join, sep } from "path"
import { StringDecoder } from "string_decoder"
import * as agentSessions from "./agentSessions"
import { encodeProjectDir, SESSION_ID_RE } from "../shared/paths"
import { emptyActivity, feedActivity, type ActivityState, type ActivitySummary } from "../shared/boardActivity"
import type { WatchEntry } from "../shared/boardWatch"

/**
 * Tails Claude Code transcripts for Task-board cards and pushes a running
 * activity summary per card (spec 5.2, decisions 7.1, 7.4, 7.5).
 *
 * The renderer is untrusted here. It sends a watch list (card, pane, cwd,
 * dispatch time); the cwd only SELECTS a folder under the projects root by
 * Claude Code's own encoding, which maps every non-alphanumeric to "-", so no
 * cwd can name "..", a drive or a separator. The only file ever opened is
 * `<root>/<encoded cwd>/<sessionId>.jsonl`, with the session id checked against
 * SESSION_ID_RE, refused if it is not a regular file (a symlink planted by a
 * process in an agent terminal is not followed), and re-checked after open.
 *
 * Resolution, per card, every tick:
 *   1. The pane's agentSessions entry (written only by an exact hook match). It
 *      follows `/clear` and resume because the entry changes with them.
 *   2. Otherwise, the one transcript in the cwd folder STARTED since dispatch
 *      (its first timestamped entry, else its birth time; being written to
 *      since is not enough, an older session in another tab is) that no other
 *      watched card has claimed - and that no OTHER unresolved card would also
 *      take. Two cards sharing a candidate both stay unresolved: nothing is
 *      guessed, and nothing is pushed.
 *
 * A card outside Doing (Review or Done: the store moves a card to Review by
 * itself once files change) keeps the transcript it has and never takes another:
 * a `/clear` in a filed card's still-open pane is unrelated work. That holds
 * across a restart too: a fresh watcher has no transcript for a filed card, and
 * the folder may by then hold one a `/clear` started, so a filed card with no
 * transcript stays with none (its last summary is already persisted).
 *
 * Switching to a different transcript (a `/clear`, a resume) starts the
 * summary over from that file rather than adding to the old one. A resume can
 * copy earlier history into the new file with its original timestamps, so
 * adding would count the same work twice; a restart rebuilds from the current
 * file alone, and live tailing does the same so the two agree.
 */

export type { WatchEntry }

/** Bytes a rebuild streams before it gives up on the head and marks the tally partial. */
export const REBUILD_CAP = 67_108_864
/** Read size. feedActivity concatenates carry + chunk, so this stays well below the cap. */
const CHUNK = 1_048_576
const INTERVAL_MS = 2000
const MAX_LIST = 200
const MAX_STR = 4096
/** Bytes of a candidate's head searched for its first timestamped entry. */
const HEAD_BYTES = 65_536

interface Rec {
    entry: WatchEntry
    /** Absolute transcript path, or null while unresolved. */
    file: string | null
    offset: number
    state: ActivityState
    /** Carries a multi-byte character split across two reads. */
    decoder: StringDecoder
    /** The first read has happened (rebuild done). */
    started: boolean
    /** The rebuild started past byte 0: drop text up to the first newline. */
    skipLine: boolean
    partial: boolean
    /** JSON of the last summary pushed, for push-on-change. */
    lastPushed: string
    /** Identity of the file the offset belongs to; a different file is read from the start. */
    ino: number
    dev: number
}

const records = new Map<string, Rec>()
const listeners: Array<(cardId: string, s: ActivitySummary) => void> = []
let timer: ReturnType<typeof setInterval> | null = null
let inflight: Promise<void> | null = null
/** Latched by stopAll (quit): a watch list arriving during teardown must not re-arm the interval. */
let stopped = false
let root = join(homedir(), ".claude", "projects")
let cap = REBUILD_CAP

function newRec(entry: WatchEntry): Rec {
    return {
        entry,
        file: null,
        offset: 0,
        state: emptyActivity(),
        decoder: new StringDecoder("utf8"),
        started: false,
        skipLine: false,
        partial: false,
        lastPushed: "",
        ino: -1,
        dev: -1
    }
}

/** Point a record at a different transcript (or none), starting its summary over. */
function retarget(rec: Rec, file: string | null): void {
    const fresh = newRec(rec.entry)
    fresh.file = file
    // A summary already pushed stays pushed; only a change from it is news.
    fresh.lastPushed = rec.lastPushed
    Object.assign(rec, fresh)
}

/**
 * Validate a watch list from the renderer. Null for anything malformed, so a
 * renderer bug is ignored whole rather than half-applied. Only the four known
 * fields are copied out.
 */
export function parseWatchList(v: unknown): WatchEntry[] | null {
    if (!Array.isArray(v) || v.length > MAX_LIST) return null
    const out: WatchEntry[] = []
    const str = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_STR
    for (const item of v) {
        if (typeof item !== "object" || item === null) return null
        const o = item as Record<string, unknown>
        if (!str(o.cardId) || !str(o.termId) || !str(o.cwd)) return null
        if (typeof o.dispatchedAt !== "number" || !Number.isFinite(o.dispatchedAt)) return null
        if (typeof o.doing !== "boolean") return null
        out.push({ cardId: o.cardId, termId: o.termId, cwd: o.cwd, dispatchedAt: o.dispatchedAt, doing: o.doing })
    }
    return out
}

/**
 * Reconcile the watched set: new cards start (and rebuild on the next tick),
 * removed cards stop, unchanged cards keep their offset. The 2 s interval runs
 * only while the list is non-empty. `root` and `cap` are test seams.
 */
export function setWatchList(
    entries: WatchEntry[],
    opts: { root?: string; cap?: number } = {}
): void {
    if (opts.root !== undefined) root = opts.root
    if (opts.cap !== undefined) cap = opts.cap
    if (stopped) return
    const next = new Map<string, Rec>()
    for (const e of entries) {
        const prev = records.get(e.cardId)
        const same =
            prev &&
            prev.entry.termId === e.termId &&
            prev.entry.cwd === e.cwd &&
            prev.entry.dispatchedAt === e.dispatchedAt
        // A column change is not a new card: keep the record (and its offset).
        if (same) prev.entry.doing = e.doing
        next.set(e.cardId, same ? prev : newRec({ ...e }))
    }
    records.clear()
    for (const [k, r] of next) records.set(k, r)
    if (records.size > 0 && !timer) {
        timer = setInterval(() => void tick(), INTERVAL_MS)
    } else if (records.size === 0 && timer) {
        clearInterval(timer)
        timer = null
    }
}

/** Register a listener for summary changes. */
export function onActivity(cb: (cardId: string, s: ActivitySummary) => void): void {
    listeners.push(cb)
}

/** Stop watching everything and clear the interval. Called on quit. */
export function stopAll(): void {
    stopped = true
    if (timer) clearInterval(timer)
    timer = null
    records.clear()
}

/** Test seam: forget listeners, records and options. */
export function __resetForTest(): void {
    stopAll()
    stopped = false
    listeners.length = 0
    root = join(homedir(), ".claude", "projects")
    cap = REBUILD_CAP
}

/**
 * The folder Claude Code uses for a cwd, or null if the cwd selects nothing.
 * The folder must be a real directory: a junction or symlink there (which any
 * process in an agent pane can plant, without admin) would otherwise carry
 * every read below out of root. lstat reports a Windows junction as a link.
 */
async function folderFor(cwd: string): Promise<string | null> {
    const enc = encodeProjectDir(cwd)
    if (!enc) return null
    const dir = join(root, enc)
    // Belt and braces: the encoding cannot produce a separator or "..", but the
    // invariant this module rests on is "under root", so check it as such.
    if (!dir.startsWith(root + sep)) return null
    try {
        const st = await fsp.lstat(dir)
        return st.isDirectory() && !st.isSymbolicLink() ? dir : null
    } catch {
        return null // absent or unreadable: refused, nothing to read
    }
}

/** True if `file` is a regular file (lstat: a symlink is not). */
async function isRegular(file: string): Promise<boolean> {
    try {
        return (await fsp.lstat(file)).isFile()
    } catch {
        return false
    }
}

/** The transcript the pane's hook-recorded session points at, if it exists. */
async function hookFile(rec: Rec): Promise<string | null> {
    const s = agentSessions.get(rec.entry.termId)
    if (!s || typeof s.cliSessionId !== "string" || !SESSION_ID_RE.test(s.cliSessionId)) return null
    // The card's cwd first (where the agent was launched); then the cwd the
    // hook reported, in case they differ. Both only select a folder.
    for (const cwd of [rec.entry.cwd, s.cwd]) {
        const dir = typeof cwd === "string" ? await folderFor(cwd) : null
        if (!dir) continue
        const file = join(dir, s.cliSessionId + ".jsonl")
        if (await isRegular(file)) return file
    }
    return null
}

/**
 * When a transcript started: the timestamp of the first entry that has one in
 * its head (bounded read), else the file's birth time. Infinity when it cannot
 * be read, or is no longer the file `st` described (swapped for a link).
 */
async function startedAt(file: string, st: Stats): Promise<number> {
    let head: string
    try {
        const handle = await fsp.open(file, "r")
        try {
            const opened = await handle.stat()
            if (!opened.isFile() || opened.ino !== st.ino || opened.dev !== st.dev) return Infinity
            const buf = Buffer.alloc(Math.min(HEAD_BYTES, opened.size))
            const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
            head = buf.subarray(0, bytesRead).toString("utf8")
        } finally {
            await handle.close()
        }
    } catch {
        return Infinity
    }
    const lines = head.split("\n")
    lines.pop() // the last piece may be a line cut by the bound, or still being written
    for (const line of lines) {
        if (!line.includes('"timestamp"')) continue
        try {
            const o: unknown = JSON.parse(line)
            const ts = typeof o === "object" && o !== null ? (o as Record<string, unknown>).timestamp : undefined
            const t = typeof ts === "string" ? Date.parse(ts) : NaN
            if (Number.isFinite(t)) return t
        } catch {
            continue
        }
    }
    // Claude Code opens a transcript with a few untimed lines; a file still
    // inside them falls back to NTFS's birth time (0 where unsupported, which
    // refuses the file rather than guessing).
    return st.birthtimeMs
}

/**
 * Transcripts in the card's cwd folder started since dispatch. `starts` memoises
 * each file's start for one tick, so many cards in one folder read each head once.
 */
async function candidates(rec: Rec, starts: Map<string, Promise<number>>): Promise<string[]> {
    const dir = await folderFor(rec.entry.cwd)
    if (!dir) return []
    let names: string[]
    try {
        names = await fsp.readdir(dir)
    } catch {
        return [] // no folder yet, or unreadable: either way nothing to resolve to
    }
    const out: string[] = []
    for (const name of names) {
        if (!name.endsWith(".jsonl")) continue
        const id = name.slice(0, -".jsonl".length)
        if (!SESSION_ID_RE.test(id)) continue
        const file = join(dir, name)
        try {
            const st = await fsp.lstat(file)
            // mtime first: cheap, and a file untouched since dispatch cannot
            // have started after it. Then the start itself (spec 7.4).
            if (!st.isFile() || st.mtimeMs <= rec.entry.dispatchedAt) continue
            const key = `${file}\0${st.dev}\0${st.ino}`
            let start = starts.get(key)
            if (!start) {
                start = startedAt(file, st)
                starts.set(key, start)
            }
            if ((await start) >= rec.entry.dispatchedAt) out.push(file)
        } catch {
            continue // vanished between readdir and lstat
        }
    }
    return out
}

/** Feed decoded text into the record, honouring a pending first-line skip. */
function feed(rec: Rec, text: string): void {
    if (rec.skipLine) {
        const nl = text.indexOf("\n")
        if (nl === -1) return
        text = text.slice(nl + 1)
        rec.skipLine = false
    }
    if (text) rec.state = feedActivity(rec.state, text, rec.entry.dispatchedAt, Date.now())
}

/** Read whatever is new in the record's file since its offset. */
async function readNew(rec: Rec): Promise<void> {
    const file = rec.file
    if (!file) return
    let pre
    try {
        pre = await fsp.lstat(file)
    } catch {
        return // gone for now; keep the offset in case it comes back
    }
    if (!pre.isFile()) return
    // Truncated, or a different file now at this path (the offset belongs to the
    // old one; reading the new one from it would parse a line from its middle).
    if (rec.started && (pre.size < rec.offset || pre.ino !== rec.ino || pre.dev !== rec.dev)) retarget(rec, file)
    if (!rec.started) {
        const start = Math.max(0, pre.size - cap)
        rec.offset = start
        rec.skipLine = start > 0
        rec.partial = start > 0
        rec.started = true
        rec.ino = pre.ino
        rec.dev = pre.dev
    }
    if (pre.size <= rec.offset) return
    const handle = await fsp.open(file, "r")
    try {
        // The path could have been swapped for a link between lstat and open.
        const st = await handle.stat()
        if (!st.isFile() || st.ino !== pre.ino || st.dev !== pre.dev) return
        const end = Math.min(st.size, pre.size)
        // Shrank between lstat and open: nothing to read now; the next tick sees
        // size < offset and rebuilds.
        if (end <= rec.offset) return
        const buf = Buffer.allocUnsafe(Math.min(CHUNK, end - rec.offset))
        while (rec.offset < end) {
            const len = Math.min(buf.length, end - rec.offset)
            const { bytesRead } = await handle.read(buf, 0, len, rec.offset)
            if (bytesRead <= 0) break
            rec.offset += bytesRead
            feed(rec, rec.decoder.write(buf.subarray(0, bytesRead)))
        }
    } finally {
        await handle.close()
    }
    if (rec.partial) rec.state.summary.partial = true
}

async function runTick(): Promise<void> {
    const recs = [...records.values()]
    const target = new Map<Rec, string>()

    // 1. Exact matches from the hook-recorded session. A pane named by more
    // than one card is not an exact match for any of them: only a renderer bug
    // or a hostile one sends that, and honouring it let one transcript be
    // rebuilt once per card (up to MAX_LIST times REBUILD_CAP of reading).
    const perPane = new Map<string, number>()
    for (const rec of recs) perPane.set(rec.entry.termId, (perPane.get(rec.entry.termId) ?? 0) + 1)
    for (const rec of recs) {
        if ((perPane.get(rec.entry.termId) ?? 0) > 1) continue
        // Outside Doing, a card does not follow its pane to a transcript (a
        // /clear there is new, unrelated work). Not even when it has none yet:
        // after a restart that is every filed card, and the pane's session is
        // whatever the agent is doing now, not what the card did.
        if (!rec.entry.doing) continue
        const f = await hookFile(rec)
        if (f) target.set(rec, f)
    }
    const hookClaimed = new Set(target.values())
    // A card keeps what it already resolved, unless a hook match says that
    // transcript belongs to someone else.
    for (const rec of recs) {
        if (!target.has(rec) && rec.file && !hookClaimed.has(rec.file)) target.set(rec, rec.file)
    }

    // 2. Fallback for the rest: a sole, unclaimed, unshared candidate.
    const claimed = new Set(target.values())
    // A card outside Doing is never offered one: it keeps what it has, or none.
    // A shared pane gets no fallback either: it is the same bug, and each such
    // card would otherwise rescan the folder.
    const pending = recs.filter(
        (r) => !target.has(r) && r.entry.doing && (perPane.get(r.entry.termId) ?? 0) <= 1
    )
    const starts = new Map<string, Promise<number>>()
    const cands = new Map<Rec, string[]>()
    const seen = new Map<string, number>()
    for (const rec of pending) {
        const list = (await candidates(rec, starts)).filter((f) => !claimed.has(f))
        cands.set(rec, list)
        for (const f of list) seen.set(f, (seen.get(f) ?? 0) + 1)
    }
    for (const rec of pending) {
        const list = cands.get(rec) ?? []
        if (list.length === 1 && seen.get(list[0]) === 1) target.set(rec, list[0])
    }

    // 3. Read and push.
    for (const rec of recs) {
        const file = target.get(rec) ?? null
        if (file !== rec.file) retarget(rec, file)
        if (!rec.file) continue
        try {
            await readNew(rec)
        } catch (err) {
            console.warn(`[boardActivity] could not read a transcript: ${(err as Error).message}`)
            continue
        }
        // Removed (or replaced) while this tick was reading: not ours to push.
        if (records.get(rec.entry.cardId) !== rec) continue
        const json = JSON.stringify(rec.state.summary)
        if (json === rec.lastPushed) continue
        rec.lastPushed = json
        const summary = { ...rec.state.summary }
        for (const cb of listeners) cb(rec.entry.cardId, summary)
    }
}

/**
 * One poll of every watched card. Exported for tests; the interval calls it.
 * A call while a tick is running joins that tick instead of starting another.
 */
export function tick(): Promise<void> {
    if (!inflight) {
        inflight = runTick().finally(() => {
            inflight = null
        })
    }
    return inflight
}
