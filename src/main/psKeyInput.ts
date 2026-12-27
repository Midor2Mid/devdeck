/**
 * Typed and pasted text for Windows PowerShell, sent as key events
 * (audit2 TERMINAL-15).
 *
 * ConPTY turns plain input text into console key events. A character the
 * keyboard layout cannot type (box drawing, arrows, check marks...) becomes
 * an Alt+numpad sequence, and PSReadLine 2.0, which Windows PowerShell 5.1
 * ships with, throws those away: `┌─┐` typed or pasted never reached the
 * command line. Measured in DevDeck: `A┌─┐▁é中B` arrived as `Aé中B`.
 *
 * ConPTY also reads win32-input-mode sequences, `ESC [ Vk ; Sc ; Uc ; Kd ; Cs
 * ; Rc _`, whether or not it asked for them, and makes exactly that key event.
 * So each non-ASCII character goes as one key-down event carrying it
 * (`ESC[;;9484;1_`), which PSReadLine inserts like any typed character.
 *
 * Two limits of the inbox ConPTY shape this:
 * - A parameter is capped at 32767, so only U+0080..U+7FFF can be encoded.
 *   Anything above (most CJK ideographs, Hangul, every emoji's surrogate
 *   halves) is left as plain text, which is what it was before: CJK still
 *   arrives that way, emoji are still dropped.
 * - It reads its input pipe 256 bytes at a time, and a sequence cut across two
 *   reads is lost - in the measurement, every sequence that started near a
 *   multiple of 256 in one write. So text that needs encoding is written in
 *   pieces of at most PIECE_MAX units, cut only between characters, with a
 *   timer tick between pieces so each is read on its own. 10 of 10 runs of
 *   about 15 KB encoded were exact this way; one unpaced write failed 5 of 5.
 *
 * Input with nothing to encode (all ASCII, the common case) is written
 * unchanged and at once, unless earlier pieces are still waiting, in which
 * case it waits behind them so the order holds - except Ctrl+C, which drops
 * the waiting pieces and goes at once, so a big paste can still be stopped.
 *
 * Pure (no node-pty), with an injectable scheduler.
 */

import { PASTE_END, type Schedule } from "./ptyWriteQueue"

/** Largest piece written at once, in UTF-16 units (all ASCII after encoding). */
export const PIECE_MAX = 200

/** Highest code unit the inbox ConPTY's parameter parser keeps intact. */
const ENCODE_MAX = 0x7fff

const ESC = "\x1b"
const INTERRUPT = "\x03"

/** The key-down event for one character, in win32-input-mode's shortest form. */
export function keyEventFor(code: number): string {
    // Vk and Sc empty (0), Uc the character, Kd 1 (down); Cs 0 and Rc 1 are
    // the defaults. A key-up is not needed: the console reader ignores it.
    return `${ESC}[;;${code};1_`
}

/** True when `code` is a character this module sends as a key event. */
function encodable(code: number): boolean {
    return code >= 0x80 && code <= ENCODE_MAX
}

/** Whether any character in `data` would be sent as a key event. */
export function needsKeyEvents(data: string): boolean {
    for (let i = 0; i < data.length; i++) if (encodable(data.charCodeAt(i))) return true
    return false
}

/**
 * Split `data` into the units that must not be cut: a key event, a surrogate
 * pair, or one plain character. A character right after a lone ESC stays plain,
 * because ESC+char is how a terminal sends Alt+char.
 */
export function encodeKeys(data: string): string[] {
    const out: string[] = []
    for (let i = 0; i < data.length; i++) {
        const code = data.charCodeAt(i)
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < data.length) {
            out.push(data.slice(i, i + 2))
            i++
        } else if (encodable(code) && data[i - 1] !== ESC) {
            out.push(keyEventFor(code))
        } else {
            out.push(data[i])
        }
    }
    return out
}

/** Join units into pieces of at most PIECE_MAX units, never cutting a unit. */
export function piecesOf(units: string[]): string[] {
    const pieces: string[] = []
    let cur = ""
    for (const u of units) {
        if (cur.length > 0 && cur.length + u.length > PIECE_MAX) {
            pieces.push(cur)
            cur = ""
        }
        cur += u
    }
    if (cur) pieces.push(cur)
    return pieces
}

export interface KeyInputSink {
    write: (data: string) => void
    /** Drop every waiting piece and refuse further writes. Idempotent. */
    close: () => void
}

const nextTick: Schedule = (fn, ms) => {
    const h = setTimeout(fn, ms)
    return () => clearTimeout(h)
}

/**
 * A sink in front of `write` (node-pty's) that encodes and paces as described
 * above. `write` may throw (the process died); the sink then stops.
 */
export function createKeyInputSink(write: (data: string) => void, schedule: Schedule = nextTick): KeyInputSink {
    let waiting: string[] = []
    // Non-null from any write until the next tick: the pipe may still hold
    // that write unread, so a piece with key events must not join it.
    let cancel: (() => void) | null = null
    let closed = false

    const close = (): void => {
        closed = true
        waiting = []
        cancel?.()
        cancel = null
    }

    const put = (piece: string): void => {
        try {
            write(piece)
        } catch {
            close()
            return
        }
        cancel ??= schedule(step, 0)
    }

    function step(): void {
        cancel = null
        if (closed) return
        const piece = waiting.shift()
        if (piece !== undefined) put(piece)
    }

    return {
        write: (data: string): void => {
            if (closed || data.length === 0) return
            if (data === INTERRUPT && waiting.length > 0) {
                // Ctrl+C must not wait behind a paste's encoded backlog. The
                // rest of that paste is dropped, as the paste queue drops its
                // own unwritten part; PSReadLine discards the line on Ctrl+C
                // anyway. A bracket end the paste queue owes is still written,
                // but never the Enter that may follow it: that would submit
                // the cut-short paste.
                const owed = waiting.some((w) => w.startsWith(PASTE_END))
                waiting = []
                if (owed) put(PASTE_END)
                if (!closed) put(data)
                return
            }
            if (!needsKeyEvents(data)) {
                // Plain text may follow a write in the same tick; it only has
                // to wait behind pieces that are still queued.
                if (waiting.length === 0) put(data)
                else waiting.push(data)
                return
            }
            waiting.push(...piecesOf(encodeKeys(data)))
            // Idle (nothing written this tick): the first piece goes now and
            // the gap is between pieces. Otherwise the next tick starts it.
            if (cancel === null) step()
        },
        close
    }
}
