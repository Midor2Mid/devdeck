export const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
export const CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
export const OTHER = /\x1b[=>()][0-9A-Za-z]?/g
// Control chars to drop — but keep \t (09) and \n (0a); \r is handled first.
export const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
// Cursor moves that change ROW: CUP (H, f), up/down (A, B), next/previous line
// (E, F) and line-absolute (d). ConPTY paints the line after an input echo or a
// skipped blank row with one of these instead of `\r\n`, so deleting them with
// the rest of CSI fused two screen rows into one tail line -- an answered
// permission menu and the agent's next output read as one line, and the spent
// options still looked like the last thing on screen (UX pass 7, item 1).
// A tail is linear and cannot overwrite, so a row move becomes a line break:
// at worst a redraw splits a row into fragments, never joins two.
export const ROW_MOVE = /\x1b\[[0-9;]*[HfABEFd]/g

/** Append a chunk to the prior tail, strip terminal control noise, cap length. */
export function cleanTail(prev: string, chunk: string, max = 200): string {
    let s = prev + chunk
    s = s.replace(OSC, "").replace(ROW_MOVE, "\n").replace(CSI, "").replace(OTHER, "")
    s = s.replace(/\r/g, "\n").replace(CTRL, "")
    if (s.length > max) s = s.slice(s.length - max)
    return s
}

/**
 * cleanTail's result, computed without rescanning `prev` and capped lazily.
 *
 * `prev` is always cleanTail output, which holds no ESC, no CR and no control
 * byte, so every match of the strip regexes over `prev + chunk` lies inside
 * `chunk`: cleaning the chunk alone and appending gives the same text. The cap
 * is applied only once the tail passes `max + slack`; readers take
 * `capTail(t, max)`, which is the same suffix cleanTail would have kept.
 *
 * Main's pty handler sees ConPTY output as thousands of ~180-byte chunks; the
 * eager form rescanned the whole 4000-char tail with six regexes for each.
 */
export function appendTail(prev: string, chunk: string, max: number, slack = 16 * 1024): string {
    return appendCleaned(prev, cleanTail("", chunk, Infinity), max, slack)
}

/** appendTail for a chunk the caller already cleaned (and wants the length of). */
export function appendCleaned(prev: string, cleaned: string, max: number, slack = 16 * 1024): string {
    const s = prev + cleaned
    return s.length > max + slack ? s.slice(s.length - max) : s
}

/** A tail kept by appendTail, cut to the `max` cleanTail would have kept. */
export function capTail(t: string, max: number): string {
    return t.length > max ? t.slice(t.length - max) : t
}

/** The last non-empty, trimmed line of a cleaned tail — the display peek. */
export function peekLine(tail: string): string {
    const lines = tail.split("\n")
    for (let i = lines.length - 1; i >= 0; i--) {
        const t = lines[i].trim()
        if (t) return t
    }
    return ""
}

/** The last N non-empty, trimmed lines of a cleaned tail — for the expanded view. */
export function lastLines(tail: string, n: number): string {
    return tail
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-n)
        .join("\n")
}

/** Cap on a carried segment, so a stream with no newline can't grow it unbounded. */
export const CARRY_MAX = 4000

/**
 * Whether the first of the last `n` lines of a capped tail is NOT the true
 * start of what is above it: more than `n` non-empty lines exist (rows above
 * the window were dropped), or the character cap cut the stream (`end` past
 * the kept `text`) and the kept text does not start on a line boundary, so
 * its first line is a fragment. `end` is the absolute stream position of the
 * tail's end (pty `tailWindow`).
 */
export function windowCut(text: string, end: number, n: number): boolean {
    const lines = text.split("\n").filter((l) => l.trim())
    if (lines.length > n) return true
    return end > text.length && !text.startsWith("\n")
}
