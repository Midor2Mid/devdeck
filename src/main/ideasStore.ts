/**
 * On-disk state of the Ideas report, all under `userData/ideas/`:
 * - `reports/<id>.json`: one finished report, written once with atomicWrite
 * - `decisions.json`: the user's accepted / later / dismissed, keyed by idea id
 * - `state.json`: `lastFinishedAt`, the ids of reports the user has read, and
 *   whether the user has ever pressed Generate (it releases the automatic run)
 * - `run.lock`: the pid of the process running a report right now
 * - `work/<id>/`: the scratch cwd each agent runs in (owned by ideas.ts)
 *
 * Every loader keeps "missing" apart from "unreadable" (readJson), and every
 * writer refuses when the file it would replace exists and could not be read:
 * a decisions.json held by an antivirus scan must not come back empty.
 */

import { app } from "electron"
import { join } from "path"
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, existsSync } from "fs"
import { atomicWrite } from "./atomic"
import { readJson } from "./readJson"
import { reportOutcome } from "../shared/ideas"
import type { Decision, DecisionRec, IdeasListEntry, IdeasReport } from "../shared/ideas"

/** Report and idea ids: what main issues, and the only shape IPC accepts. */
const ID_RE = /^[A-Za-z0-9-]+$/
const ID_MAX = 64
/** Report file names main writes: local date, optionally `-2`, `-3`... */
const REPORT_FILE_RE = /^(\d{4}-\d{2}-\d{2}(?:-\d+)?)\.json$/
/** `readIds` only needs to cover reports that still exist; keep it bounded. */
const READ_IDS_MAX = 200
/**
 * A lock older than this is stale whatever its pid says. The longest possible
 * run is under 30 minutes of timeouts; without an age bound, a dead DevDeck's
 * pid reused by an unrelated process would block every future run.
 */
const LOCK_MAX_AGE_MS = 2 * 60 * 60 * 1000
const DECISIONS: readonly Decision[] = ["accepted", "later", "dismissed"]

/** `userData/ideas`. */
export function ideasDir(): string {
    return join(app.getPath("userData"), "ideas")
}
function reportsDir(): string {
    return join(ideasDir(), "reports")
}
function decisionsFile(): string {
    return join(ideasDir(), "decisions.json")
}
function stateFile(): string {
    return join(ideasDir(), "state.json")
}
function lockFile(): string {
    return join(ideasDir(), "run.lock")
}
/** The scratch root; each run gets `work/<id>`. */
export function workRoot(): string {
    return join(ideasDir(), "work")
}

/** True for a string main could have issued as a report or idea id. */
export function isIdeasId(v: unknown): v is string {
    return typeof v === "string" && v.length > 0 && v.length <= ID_MAX && ID_RE.test(v)
}

/**
 * Exactly the report ids `nextReportId` issues (`YYYY-MM-DD`, optionally `-N`).
 * A report id becomes a file name, so the broad id pattern is not enough:
 * "CON", "NUL", "COM1" pass it, and on Windows 10 `CON.json` / `COM1.json`
 * still name devices, which a synchronous read on main would open.
 */
export function isReportId(v: unknown): v is string {
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}(?:-\d{1,6})?$/.test(v)
}

/** Exactly the idea ids `ideaId` issues: 10 lowercase hex characters. */
export function isIdeaId(v: unknown): v is string {
    return typeof v === "string" && /^[0-9a-f]{10}$/.test(v)
}

// ---------------------------------------------------------------------------
// Reports

/** `YYYY-MM-DD` in the LOCAL time zone: "today's report" is the user's today. */
export function localDay(t: number): string {
    const d = new Date(t)
    const p = (n: number): string => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** The id a report finishing now gets: the local date, then `-2`, `-3`... if taken. */
export function nextReportId(now: number): string {
    const base = localDay(now)
    if (!existsSync(join(reportsDir(), `${base}.json`))) return base
    for (let n = 2; ; n++) {
        const id = `${base}-${n}`
        if (!existsSync(join(reportsDir(), `${id}.json`))) return id
    }
}

function isReport(v: unknown): v is IdeasReport {
    if (!v || typeof v !== "object") return false
    const r = v as Record<string, unknown>
    return (
        typeof r.id === "string" &&
        typeof r.finishedAt === "number" &&
        Array.isArray(r.finalists) &&
        Array.isArray(r.dropped) &&
        Array.isArray(r.stages) &&
        Array.isArray(r.incomplete)
    )
}

/** Write a finished report. Throws if the write fails; the caller logs. */
export function writeReport(report: IdeasReport): void {
    mkdirSync(reportsDir(), { recursive: true })
    atomicWrite(join(reportsDir(), `${report.id}.json`), JSON.stringify(report, null, 2))
}

/** Reports on disk, newest first. A file that does not parse as a report is skipped. */
export function listReports(): IdeasListEntry[] {
    let names: string[]
    try {
        names = readdirSync(reportsDir())
    } catch {
        return []
    }
    const out: IdeasListEntry[] = []
    for (const name of names) {
        const m = REPORT_FILE_RE.exec(name)
        if (!m) continue
        const r = readJson<unknown>(join(reportsDir(), name))
        if (!r.ok || !isReport(r.data)) continue
        out.push({ id: m[1], finishedAt: r.data.finishedAt, finalists: r.data.finalists.length, outcome: reportOutcome(r.data) })
    }
    return out.sort((a, b) => b.finishedAt - a.finishedAt)
}

/** One report, or null. The id is shape-checked, so it cannot name a path outside reports/. */
export function getReport(id: unknown): IdeasReport | null {
    if (!isReportId(id)) return null
    const r = readJson<unknown>(join(reportsDir(), `${id}.json`))
    return r.ok && isReport(r.data) ? r.data : null
}

// ---------------------------------------------------------------------------
// Decisions

function isDecisionRec(v: unknown): v is DecisionRec {
    if (!v || typeof v !== "object") return false
    const d = v as Record<string, unknown>
    return (
        isIdeasId(d.ideaId) &&
        isIdeasId(d.reportId) &&
        typeof d.title === "string" &&
        DECISIONS.includes(d.decision as Decision) &&
        (d.reason === undefined || typeof d.reason === "string") &&
        typeof d.at === "number"
    )
}

/**
 * All decisions, or `unreadable` when decisions.json exists and could not be
 * read. Entries that are not valid records are dropped on load: they end up in
 * agent prompts, so a hand-edited file must not put arbitrary shapes there.
 */
export function loadDecisions(): { ok: true; recs: DecisionRec[] } | { ok: false } {
    const r = readJson<Record<string, unknown>>(decisionsFile())
    if (!r.ok) return r.reason === "missing" ? { ok: true, recs: [] } : { ok: false }
    const data = r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : {}
    return { ok: true, recs: Object.values(data).filter(isDecisionRec) }
}

/** Record (or replace) the decision for one idea. Throws when decisions.json is unreadable. */
export function saveDecision(rec: DecisionRec): void {
    const cur = loadDecisions()
    if (!cur.ok) throw new Error("decisions.json exists but could not be read; refusing to overwrite it")
    const map: Record<string, DecisionRec> = {}
    for (const d of cur.recs) map[d.ideaId] = d
    map[rec.ideaId] = rec
    mkdirSync(ideasDir(), { recursive: true })
    atomicWrite(decisionsFile(), JSON.stringify(map, null, 2))
}

// ---------------------------------------------------------------------------
// State

interface IdeasState {
    lastFinishedAt?: number
    readIds: string[]
    /** Set once by the first manual Generate; never cleared. */
    manualGenerated?: true
}

function loadState(): { ok: true; state: IdeasState } | { ok: false } {
    const r = readJson<Record<string, unknown>>(stateFile())
    if (!r.ok) return r.reason === "missing" ? { ok: true, state: { readIds: [] } } : { ok: false }
    const d = r.data && typeof r.data === "object" ? r.data : {}
    return {
        ok: true,
        state: {
            lastFinishedAt: typeof d.lastFinishedAt === "number" ? d.lastFinishedAt : undefined,
            readIds: Array.isArray(d.readIds) ? d.readIds.filter(isIdeasId) : [],
            ...(d.manualGenerated === true ? { manualGenerated: true as const } : {})
        }
    }
}

/** Read-modify-write; refuses (returns false) when state.json exists and is unreadable. */
function updateState(fn: (s: IdeasState) => void): boolean {
    const cur = loadState()
    if (!cur.ok) {
        console.error("[ideas] refusing to save state.json: it exists but could not be read")
        return false
    }
    fn(cur.state)
    cur.state.readIds = cur.state.readIds.slice(-READ_IDS_MAX)
    try {
        mkdirSync(ideasDir(), { recursive: true })
        atomicWrite(stateFile(), JSON.stringify(cur.state, null, 2))
        return true
    } catch (err) {
        console.error("[ideas] could not save state.json:", (err as Error).message)
        return false
    }
}

/**
 * When the last run finished: the later of state.json and the newest report.
 * Both, because state.json may be unreadable and a report may predate a state
 * write that failed; either alone would make the 20 h rule fire too often.
 */
export function lastFinishedAt(): number | undefined {
    const s = loadState()
    const fromState = s.ok ? s.state.lastFinishedAt : undefined
    const fromReports = listReports()[0]?.finishedAt
    if (fromState === undefined) return fromReports
    if (fromReports === undefined) return fromState
    return Math.max(fromState, fromReports)
}

/** Record a finished run. */
export function recordFinished(at: number): void {
    updateState((s) => {
        s.lastFinishedAt = at
    })
}

/** Remember that the user has pressed Generate at least once. */
export function recordManualGenerate(): void {
    if (hasManualGenerated()) return
    updateState((s) => {
        s.manualGenerated = true
    })
}

/** True once the user has pressed Generate. Unreadable state reads as false. */
export function hasManualGenerated(): boolean {
    const s = loadState()
    return s.ok && s.state.manualGenerated === true
}

/** Ids of reports the user has opened. Unreadable state reads as "all unread". */
export function readIds(): string[] {
    const s = loadState()
    return s.ok ? s.state.readIds : []
}

/** Mark a report read. False when the report does not exist or state could not be saved. */
export function markRead(id: unknown): boolean {
    if (!isReportId(id) || !getReport(id)) return false
    return updateState((s) => {
        if (!s.readIds.includes(id)) s.readIds.push(id)
    })
}

// ---------------------------------------------------------------------------
// Run lock: one run across every DevDeck process on this machine.

function pidAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch (err) {
        // EPERM: it exists, we just may not signal it.
        return (err as NodeJS.ErrnoException).code === "EPERM"
    }
}

/**
 * Take `run.lock`, creating it exclusively (`wx`) so two processes cannot both
 * win. An existing lock is broken only when it is provably stale: its pid is
 * dead, or it is our own pid (the caller has already checked that no run is in
 * flight in this process), or it is older than LOCK_MAX_AGE_MS, or its content
 * is not a pid at all. A lock we cannot read is left alone: not knowing whose
 * it is is not evidence that it is stale.
 */
export function acquireLock(): boolean {
    try {
        mkdirSync(ideasDir(), { recursive: true })
    } catch {
        return false
    }
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            writeFileSync(lockFile(), String(process.pid), { flag: "wx" })
            return true
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "EEXIST") return false
        }
        let text: string
        let age: number
        try {
            text = readFileSync(lockFile(), "utf8").trim()
            age = Date.now() - statSync(lockFile()).mtimeMs
        } catch (err) {
            // Gone between our create and our read: just try again.
            if ((err as NodeJS.ErrnoException).code === "ENOENT") continue
            return false
        }
        const pid = /^\d+$/.test(text) ? Number(text) : NaN
        const stale = !Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || !pidAlive(pid) || age > LOCK_MAX_AGE_MS
        if (!stale) return false
        try {
            unlinkSync(lockFile())
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT") return false
        }
    }
    return false
}

/** Release the lock, but only if it is still ours. */
export function releaseLock(): void {
    try {
        if (readFileSync(lockFile(), "utf8").trim() === String(process.pid)) unlinkSync(lockFile())
    } catch {
        /* already gone */
    }
}
