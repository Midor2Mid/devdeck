/**
 * The local usage log: an append-only JSONL of allow-listed event names, plus a
 * daily rollup of the ones old enough to stop being individually interesting.
 * Both live in the user data directory and never leave the machine; the only
 * reader is the Ideas report.
 *
 * **What is and is not a boundary here.** `track` is the single lane into the
 * file. It takes a name and a number from a caller that may be a renderer in a
 * render loop, so it validates both: the name must be *exactly* one of
 * `USAGE_EVENTS` (an equality check against a closed set, not a pattern over
 * text), `n` must be a finite number in `[0, 1e7]`, and the timestamp, file
 * path and line format are main's. There is no way to steer the bytes. This is
 * an input-shape check, not a security boundary: whoever can call it already has
 * the app.
 *
 * **Append, not rewrite** (same reasoning as `ledger.ts` and `crashSink.ts`): an
 * append cannot destroy what is already in the file. The one place this module
 * replaces a file is `rollUp`, which goes through `atomicWrite` and refuses to
 * run when either file exists and could not be read -- never write over a file
 * you failed to read.
 */

import { app } from "electron"
import { join } from "path"
import { appendFileSync, closeSync, openSync, readFileSync, readSync, rmSync, statSync } from "fs"
import { atomicWrite } from "./atomic"
import {
    isUsageEvent,
    type DailyRollup,
    type UsageEventName,
    type UsageLine
} from "../shared/usageEvents"

/** At most this many accepted events per window, counted per process. */
export const RATE_MAX = 60
export const RATE_WINDOW_MS = 10_000
/** `n` is a magnitude (milliseconds, a count); anything outside this is a bug or an attack. */
export const N_MAX = 10_000_000
/**
 * The events file never grows past this. At the rate cap a looping or hostile
 * renderer can write ~25 MB a day, and the file is read whole by every Ideas
 * gather and by the launch roll-up; a real week of use is well under 1 MB.
 * Past the cap new events are dropped until the roll-up folds old lines away.
 */
export const MAX_EVENTS_BYTES = 4 * 1024 * 1024
/** Lines younger than this stay individually readable; older ones are folded into daily counts. */
export const KEEP_LINES_DAYS = 7
/** Daily counts older than this are dropped. */
export const KEEP_DAILY_DAYS = 90

const DAY_MS = 86_400_000

function eventsFile(): string {
    return join(app.getPath("userData"), "usage-events.jsonl")
}

function dailyFile(): string {
    return join(app.getPath("userData"), "usage-daily.json")
}

function firstFile(): string {
    return join(app.getPath("userData"), "usage-first.json")
}

/** Test-only: names the store files so a test can plant a torn line directly. */
export function usagePaths(): { events: string; daily: string } {
    return { events: eventsFile(), daily: dailyFile() }
}

// ---------------------------------------------------------------------------
// Process state
// ---------------------------------------------------------------------------

let windowStart = 0
let windowCount = 0
/** Does the file end in a newline? null = not yet looked. A torn tail must not be appended onto. */
let endsWithNewline: boolean | null = null
/** Bytes in the events file as this process last knew it. null = not yet looked. */
let fileBytes: number | null = null
/** Has this process looked at (and if need be written) the first-record marker? */
let firstChecked = false

/** Test-only: forget everything this process has learned. */
export function resetUsageForTest(): void {
    windowStart = 0
    windowCount = 0
    endsWithNewline = null
    fileBytes = null
    firstChecked = false
}

/**
 * Size of the events file and whether it ends in a newline, from a stat and a
 * one-byte read: never the whole file. "missing" when absent; null when it
 * exists and could not be looked at.
 */
function lookAtTail(file: string): { size: number; newline: boolean } | "missing" | null {
    let fd: number | undefined
    try {
        const size = statSync(file).size
        if (size === 0) return { size, newline: true }
        fd = openSync(file, "r")
        const b = Buffer.alloc(1)
        readSync(fd, b, 0, 1, size - 1)
        return { size, newline: b[0] === 0x0a }
    } catch (err) {
        return (err as NodeJS.ErrnoException)?.code === "ENOENT" ? "missing" : null
    } finally {
        if (fd !== undefined) {
            try {
                closeSync(fd)
            } catch {
                /* already closed */
            }
        }
    }
}

/** Read a file keeping "absent" distinct from "exists and could not be read". */
function readRaw(file: string): { ok: true; text: string } | { ok: false; reason: "missing" | "unreadable" } {
    try {
        return { ok: true, text: readFileSync(file, "utf8") }
    } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { ok: false, reason: "missing" }
        return { ok: false, reason: "unreadable" }
    }
}

/** Parse one line into a valid usage line, or null. Applied to every line read back off disk. */
function parseLine(line: string): UsageLine | null {
    if (!line.trim()) return null
    let v: unknown
    try {
        v = JSON.parse(line)
    } catch {
        return null
    }
    if (!v || typeof v !== "object") return null
    const o = v as Record<string, unknown>
    if (!isUsageEvent(o.e)) return null
    // Bounded to the range Date can represent: `toISOString` throws a RangeError
    // outside +-8.64e15, and a planted line must not be able to make rollUp throw
    // on every call forever. Negative times are never ours either.
    if (typeof o.t !== "number" || !Number.isFinite(o.t) || o.t < 0 || o.t > 8.64e15) return null
    if (o.n !== undefined && !validN(o.n)) return null
    // Rebuilt field by field: an extra key on a planted line must not ride along.
    return o.n === undefined ? { e: o.e, t: o.t } : { e: o.e, t: o.t, n: o.n }
}

function validN(n: unknown): n is number {
    return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= N_MAX
}

/**
 * Record one event. Returns whether it was written, for the tests and for
 * nothing else: callers are fire-and-forget.
 *
 * Validation runs **before** the rate limiter so a flood of junk names cannot
 * use up the budget of real ones.
 */
export function track(name: unknown, n?: unknown, now: number = Date.now()): boolean {
    if (!isUsageEvent(name)) return false
    if (n !== undefined && !validN(n)) return false
    // A clock set backwards starts a new window too: otherwise windowStart sits
    // in the future and the limiter stays shut until the clock catches up.
    if (now - windowStart >= RATE_WINDOW_MS || now < windowStart) {
        windowStart = now
        windowCount = 0
    }
    if (windowCount >= RATE_MAX) return false
    windowCount++

    const line: UsageLine = n === undefined ? { e: name, t: now } : { e: name, t: now, n }
    try {
        if (endsWithNewline === null || fileBytes === null) {
            const tail = lookAtTail(eventsFile())
            // Unknown tail: a leading newline costs one blank line the reader
            // skips, while guessing wrong costs a record. An unknown size is
            // treated as full: the cap is the one thing this must not overrun.
            endsWithNewline = tail === "missing" ? true : tail ? tail.newline : false
            fileBytes = tail === "missing" ? 0 : tail ? tail.size : MAX_EVENTS_BYTES
        }
        const text = (endsWithNewline ? "" : "\n") + JSON.stringify(line) + "\n"
        if (fileBytes + text.length > MAX_EVENTS_BYTES) {
            // Re-look next time: a roll-up or clear in between may have made room.
            fileBytes = null
            return false
        }
        appendFileSync(eventsFile(), text)
        endsWithNewline = true
        fileBytes += text.length
        ensureFirstMarker()
        return true
    } catch (err) {
        console.error("[usageLog] failed to append:", err)
        // A throw does not mean nothing was written; terminate any partial line next time.
        endsWithNewline = false
        fileBytes = null
        return false
    }
}

/** A marker's `firstAt`, or null when the text is not one we wrote. */
function parseFirst(text: string): number | null {
    try {
        const v = (JSON.parse(text) as { firstAt?: unknown } | null)?.firstAt
        return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null
    } catch {
        return null
    }
}

/**
 * Persist when recording truly began, once. The oldest retained record is not
 * that: roll-up folds lines into days and prunes days after 90, so "the oldest
 * record" creeps forward forever and the Ideas brief would say recording began
 * a few months ago on a machine that has recorded for a year. A separate small
 * file, because neither log is ever rewritten to carry it.
 *
 * The value is the oldest record still on disk at the moment of writing, not
 * "now", and is frozen from then on. An install that logged for longer than
 * roll-up retains (about 90 days) gets that horizon, not its true start: the
 * older data is already gone. It does avoid the day of the upgrade. A marker that exists but cannot be read or
 * parsed is left alone (never write over a file you failed to read); readers
 * then fall back to the oldest record.
 */
function ensureFirstMarker(): void {
    if (firstChecked) return
    firstChecked = true
    try {
        const raw = readRaw(firstFile())
        if (raw.ok || raw.reason === "unreadable") return
        const began = oldestUsageAt(readUsage())
        if (began !== undefined) atomicWrite(firstFile(), JSON.stringify({ firstAt: began }))
    } catch (err) {
        console.error("[usageLog] failed to record the first-record time:", err)
    }
}

/** Sanitise a parsed daily file: only allowed names, only non-negative finite counts. */
function cleanDaily(v: unknown): DailyRollup | null {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null
    const out: DailyRollup = {}
    for (const [day, counts] of Object.entries(v as Record<string, unknown>)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
        if (!counts || typeof counts !== "object" || Array.isArray(counts)) return null
        const row: Record<string, number> = {}
        for (const [name, c] of Object.entries(counts as Record<string, unknown>)) {
            if (isUsageEvent(name) && typeof c === "number" && Number.isFinite(c) && c >= 0) row[name] = c
        }
        out[day] = row as Record<UsageEventName, number>
    }
    return out
}

function dayKey(t: number): string {
    return new Date(t).toISOString().slice(0, 10)
}

/**
 * Fold lines older than `KEEP_LINES_DAYS` into the daily counts and drop daily
 * counts older than `KEEP_DAILY_DAYS`.
 *
 * Refuses when either file exists and could not be read or parsed: folding
 * without being able to save the fold loses counts, and rewriting over an
 * unparsed file destroys the only copy. The daily file is written **first**, so
 * a crash between the two writes double-counts one batch of old lines on the
 * next run rather than losing them; an over-count of already-old events is the
 * cheaper error.
 *
 * Lines that fail to parse are dropped when the jsonl is rewritten. That is not
 * a read failure -- the file was read; those lines were never usable.
 */
export function rollUp(now: number = Date.now()): void {
    const rawEvents = readRaw(eventsFile())
    if (!rawEvents.ok && rawEvents.reason === "unreadable") {
        console.error("[usageLog] refusing to roll up: usage-events.jsonl exists but could not be read")
        return
    }
    const rawDaily = readRaw(dailyFile())
    let daily: DailyRollup = {}
    if (!rawDaily.ok) {
        if (rawDaily.reason === "unreadable") {
            console.error("[usageLog] refusing to roll up: usage-daily.json exists but could not be read")
            return
        }
    } else {
        let parsed: unknown
        try {
            parsed = JSON.parse(rawDaily.text)
        } catch {
            parsed = null
        }
        const cleaned = cleanDaily(parsed)
        if (!cleaned) {
            console.error("[usageLog] refusing to roll up: usage-daily.json is not valid")
            return
        }
        daily = cleaned
    }

    const cutoff = now - KEEP_LINES_DAYS * DAY_MS
    const kept: UsageLine[] = []
    let folded = 0
    let dropped = 0
    const text = rawEvents.ok ? rawEvents.text : ""
    for (const raw of text.split("\n")) {
        if (!raw.trim()) continue
        const line = parseLine(raw)
        if (!line) {
            dropped++
            continue
        }
        if (line.t < cutoff) {
            const day = (daily[dayKey(line.t)] ??= {} as Record<UsageEventName, number>)
            day[line.e] = (day[line.e] ?? 0) + 1
            folded++
        } else {
            kept.push(line)
        }
    }

    const oldestDay = dayKey(now - KEEP_DAILY_DAYS * DAY_MS)
    let pruned = 0
    for (const day of Object.keys(daily)) {
        if (day < oldestDay) {
            delete daily[day]
            pruned++
        }
    }

    try {
        if (folded > 0 || pruned > 0) atomicWrite(dailyFile(), JSON.stringify(daily))
        if (folded > 0 || dropped > 0) {
            atomicWrite(eventsFile(), kept.map((l) => JSON.stringify(l)).join("\n") + (kept.length ? "\n" : ""))
            endsWithNewline = true
            fileBytes = null
        }
    } catch (err) {
        console.error("[usageLog] failed to roll up:", err)
    }
}

/**
 * Everything on disk: the valid lines (oldest first) and the daily counts.
 * Unreadable or absent files read as empty -- this is for display and the
 * report, and `rollUp` makes its own decision off a fresh read.
 */
export function readUsage(_now: number = Date.now()): { lines: UsageLine[]; daily: DailyRollup; firstAt?: number } {
    const lines: UsageLine[] = []
    const rawEvents = readRaw(eventsFile())
    if (rawEvents.ok) {
        for (const raw of rawEvents.text.split("\n")) {
            const line = parseLine(raw)
            if (line) lines.push(line)
        }
    }
    let daily: DailyRollup = {}
    const rawDaily = readRaw(dailyFile())
    if (rawDaily.ok) {
        try {
            daily = cleanDaily(JSON.parse(rawDaily.text)) ?? {}
        } catch {
            daily = {}
        }
    }
    const rawFirst = readRaw(firstFile())
    const firstAt = rawFirst.ok ? parseFirst(rawFirst.text) : null
    return firstAt === null ? { lines, daily } : { lines, daily, firstAt }
}

/**
 * When the usage log began, as far as it still shows: the earliest raw line or
 * roll-up day (a day counts from its UTC midnight, the roll-up's own key).
 * Undefined when nothing is recorded. Pure; takes `readUsage`'s result.
 */
export function oldestUsageAt(u: { lines: UsageLine[]; daily: DailyRollup }): number | undefined {
    let oldest: number | undefined
    for (const l of u.lines) if (oldest === undefined || l.t < oldest) oldest = l.t
    for (const day of Object.keys(u.daily)) {
        const t = Date.parse(`${day}T00:00:00Z`)
        if (Number.isFinite(t) && (oldest === undefined || t < oldest)) oldest = t
    }
    return oldest
}

/**
 * When recording truly began: the persisted marker (which outlives roll-up
 * and pruning) or the oldest retained record, whichever is earlier. With no
 * marker (an install from before it existed) that is just the oldest record.
 */
export function usageBeganAt(u: { lines: UsageLine[]; daily: DailyRollup; firstAt?: number }): number | undefined {
    const oldest = oldestUsageAt(u)
    if (u.firstAt === undefined) return oldest
    return oldest === undefined ? u.firstAt : Math.min(u.firstAt, oldest)
}

/** Delete both files. The user's "forget everything" lane; the log works again afterwards. */
export function clearUsage(): void {
    for (const f of [eventsFile(), dailyFile(), firstFile()]) {
        try {
            rmSync(f, { force: true })
        } catch (err) {
            console.error("[usageLog] failed to clear", f, err)
        }
    }
    endsWithNewline = null
    fileBytes = null
    firstChecked = false
}

