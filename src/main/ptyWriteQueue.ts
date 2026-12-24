/**
 * Per-session input queue in front of `proc.write`.
 *
 * Why: `pty:input` used to hand any string, of any size, to one `proc.write`.
 * Measured in round 9 (round-9-main-report.md, C14): ConPTY + a raw-mode
 * reader ingests input at roughly 14 KB/s on the owner's machine, and the
 * conin pipe gives NO backpressure - the socket's `writableLength` is 0 and
 * `drain` fires at once even for a 300 KB write, because the backlog lives
 * inside conhost where nothing can see or recall it. A 5 MB paste written in
 * one go therefore held the pane for minutes, and a Ctrl+C typed meanwhile
 * queued behind all of it.
 *
 * So a big write is PACED: CHUNK_MAX units every PACE_MS (about 12.5 KB/s of
 * ASCII, just under the measured ingest), and whatever has not been handed to
 * node-pty yet can still be cancelled. What has been handed over cannot: a
 * reader slower than the pace (a line editor redrawing per key, say) still
 * builds a backlog in conhost that no cancel reaches. The pace bounds that
 * backlog for typical readers; it does not eliminate it.
 *
 * Rules, each pinned by tests/ptyWriteQueue.test.ts:
 * - SMALL IS SYNCHRONOUS. A write of <= DIRECT_MAX units while no paste is
 *   draining is one `write` call in the same task, exactly as before.
 * - INPUT CANCELS A PASTE. While a big write ("paste") drains, any new input
 *   that is not a terminal report - a keystroke, Ctrl+C, a remote decision
 *   answer, another paste - drops the paste's unwritten remainder and is then
 *   written at once. Interleaving was rejected: a key written between chunks
 *   lands INSIDE the bracketed-paste markers, where the program reads it as
 *   pasted text, and in an unbracketed shell it splices into the pasted lines.
 *   Waiting was rejected: that is the minutes-long hostage this replaces.
 * - CLOSE THE BRACKET. A write is bracketed when it starts with ESC[200~ and
 *   its LAST ESC[201~ is followed by nothing but CR/LF - the renderer's paste
 *   (`term.paste`) ends at the marker, the app's own prompts (diffai.ts
 *   `pasteThenSubmit`) end `ESC[201~\r`. Only the part before that marker is
 *   paced; the marker and its trailer are owed and go as ONE final write, so
 *   the marker is never cut across chunks. If the paste is cancelled, the
 *   marker alone is written first - the program is not left in paste mode
 *   reading the interrupt as pasted text - and the trailer is NOT: a submit
 *   after a truncated prompt would send the truncation as if it were whole.
 * - SAY SO. A cancel calls `onCancel` with the UTF-8 bytes dropped (the
 *   unwritten body plus any dropped trailer) and the write's total, so the
 *   renderer can tell the user the paste was cut short instead of leaving a
 *   silent truncation. Close (exit/kill) does not report: the pane's own exit
 *   notice already says why everything stopped.
 * - REPORTS WAIT. Replies the terminal emulator sends on its own (focus in/out,
 *   cursor-position, status and device-attribute reports, mouse reports,
 *   OSC/DCS replies) do not cancel: a focus event from clicking another tab is
 *   not the user giving up on the paste. They are queued behind it in order,
 *   at most BEHIND_MAX of them (mouse motion during a minutes-long paste would
 *   otherwise grow without bound); later ones are dropped.
 * - NO SPLIT SURROGATES. A chunk never ends between the halves of a pair.
 * - DEATH DROPS. `close()` (exit/kill) or a throwing sink drops everything
 *   left, writes nothing more (no end marker into a dead process), and cancels
 *   the pending timer.
 *
 * Pure (no electron, no node-pty), injectable scheduler.
 */

/** Writes up to this many UTF-16 units go straight through, synchronously. */
export const DIRECT_MAX = 8192
/** A paced write hands over at most this many units per tick. */
export const CHUNK_MAX = 1024
/** Delay between paced chunks. CHUNK_MAX / PACE_MS ~ 12.5 KB/s of ASCII. */
export const PACE_MS = 80

export const PASTE_START = "\x1b[200~"
export const PASTE_END = "\x1b[201~"
/** Most terminal reports held behind a draining paste. */
export const BEHIND_MAX = 256

export interface PasteCancel {
    /** UTF-8 bytes of the write that were never handed to the pty. */
    droppedBytes: number
    /** UTF-8 bytes of the whole write. */
    totalBytes: number
}

/** Run `fn` after about `ms`; returns a canceller. */
export type Schedule = (fn: () => void, ms: number) => () => void

export interface WriteQueueOpts {
    /** The real write. May throw (the process died); the queue then stops. */
    write: (data: string) => void
    schedule?: Schedule
    /** A draining paste was cut short by new input. Not called on close. */
    onCancel?: (c: PasteCancel) => void
}

export interface WriteQueue {
    write: (data: string) => void
    /** Drop everything pending and refuse further writes. Idempotent. */
    close: () => void
    /** True while a paced write still has unwritten text. */
    draining: () => boolean
}

const defaultSchedule: Schedule = (fn, ms) => {
    const h = setTimeout(fn, ms)
    return () => clearTimeout(h)
}

/**
 * One or more replies a terminal emulator generates by itself rather than from
 * a key: focus (CSI I / CSI O), cursor position (CSI r;c R, DECXCPR CSI ? r;c R),
 * status (CSI n / CSI ? ... n), keyboard-protocol query (CSI ? flags u), device attributes
 * (CSI ? / > / = ... c), mode reports (CSI ... $y), window reports (CSI ... t),
 * SGR and X10 mouse, OSC replies and DCS replies.
 */
// eslint-disable-next-line no-control-regex
const REPORT = /^(?:\x1b\[[IO]|\x1b\[\??\d+;\d+(?:;\d+)?R|\x1b\[\??[\d;]*n|\x1b\[\?\d*u|\x1b\[[?>=][\d;]*c|\x1b\[\??[\d;]*\$y|\x1b\[[\d;]*t|\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[M[\s\S]{3}|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/

export function isTerminalReport(s: string): boolean {
    return REPORT.test(s)
}

/**
 * End index (exclusive) of the next chunk of `s` starting at `from`: at most
 * CHUNK_MAX units, one fewer if that would split a surrogate pair.
 */
export function nextChunkEnd(s: string, from: number): number {
    let end = Math.min(from + CHUNK_MAX, s.length)
    if (end < s.length) {
        const last = s.charCodeAt(end - 1)
        // A high surrogate as the last unit means its low half is the next
        // unit: stop before it. CHUNK_MAX > 1, so the chunk is never empty.
        if (last >= 0xd800 && last <= 0xdbff) end--
    }
    return end
}

interface Paste {
    /** The text to pace out, WITHOUT the end marker and its trailer. */
    body: string
    offset: number
    /** `ESC[201~` plus any CR/LF trailer, still owed; "" for an unbracketed write. */
    tail: string
    totalBytes: number
}

const utf8 = (s: string): number => Buffer.byteLength(s, "utf8")

/** Split a big write into its paced body and the owed end marker + CR/LF trailer. */
function shapeOf(data: string): { body: string; tail: string } {
    if (data.startsWith(PASTE_START)) {
        const at = data.lastIndexOf(PASTE_END)
        if (at >= PASTE_START.length && /^[\r\n]*$/.test(data.slice(at + PASTE_END.length))) {
            return { body: data.slice(0, at), tail: data.slice(at) }
        }
    }
    return { body: data, tail: "" }
}

export function createWriteQueue(opts: WriteQueueOpts): WriteQueue {
    const schedule = opts.schedule ?? defaultSchedule
    let paste: Paste | null = null
    /** Terminal reports that arrived during the paste, in order. */
    let behind: string[] = []
    let cancelTimer: (() => void) | null = null
    let closed = false

    const stopTimer = (): void => {
        if (cancelTimer) {
            cancelTimer()
            cancelTimer = null
        }
    }

    const close = (): void => {
        closed = true
        paste = null
        behind = []
        stopTimer()
    }

    const sink = (data: string): boolean => {
        if (closed) return false
        try {
            opts.write(data)
            return true
        } catch {
            // The process went away. Nothing queued can land either.
            close()
            return false
        }
    }

    /** The paste is over (finished or cancelled): release what waited behind it. */
    const release = (): void => {
        paste = null
        stopTimer()
        const queued = behind
        behind = []
        for (const r of queued) if (!sink(r)) return
    }

    const step = (): void => {
        cancelTimer = null
        const p = paste
        if (closed || !p) return
        if (p.offset < p.body.length) {
            const end = nextChunkEnd(p.body, p.offset)
            const piece = p.body.slice(p.offset, end)
            p.offset = end
            if (!sink(piece)) return
        }
        if (p.offset < p.body.length) {
            cancelTimer = schedule(step, PACE_MS)
            return
        }
        if (p.tail) {
            const tail = p.tail
            p.tail = ""
            if (!sink(tail)) return
        }
        release()
    }

    /** Drop the unwritten rest of the paste, closing its bracket if it is open. */
    const cancelPaste = (): void => {
        const p = paste
        if (!p) return
        paste = null
        stopTimer()
        const dropped = utf8(p.body.slice(p.offset)) + (p.tail ? utf8(p.tail) - utf8(PASTE_END) : 0)
        if (p.tail && !sink(PASTE_END)) return
        release()
        try {
            opts.onCancel?.({ droppedBytes: dropped, totalBytes: p.totalBytes })
        } catch {
            // A listener's bug must not stop the input that cancelled the
            // paste from being written right after this.
        }
    }

    const startPaste = (data: string): void => {
        paste = { ...shapeOf(data), offset: 0, totalBytes: utf8(data) }
        // The first chunk goes now (CHUNK_MAX > PASTE_START.length, so the
        // start marker is never split); the pacing is between chunks.
        step()
    }

    return {
        write: (data: string): void => {
            if (closed || typeof data !== "string" || data.length === 0) return
            if (paste) {
                if (isTerminalReport(data)) {
                    if (behind.length < BEHIND_MAX) behind.push(data)
                    return
                }
                cancelPaste()
                if (closed) return
            }
            if (data.length <= DIRECT_MAX) sink(data)
            else startPaste(data)
        },
        close,
        draining: () => paste !== null
    }
}
