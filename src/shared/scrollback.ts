/**
 * Shell-pane scrollback that outlives the app (F3 item 5 / roadmap 16b).
 *
 * Pure: no DOM, no electron, no fs. The renderer uses it to prepare what it
 * sends and to rebuild what it shows; main uses it to refuse what it should not
 * store. Both sides sanitise, because the file on disk is outside either
 * process's control between runs.
 */

/** Lines kept per pane. Measured against ~10 panes of 5k lines (round-6-d report). */
export const SCROLLBACK_MAX_LINES = 5000
/**
 * Bytes (UTF-8) kept per pane. Matches main's own live buffer cap (pty.ts
 * BUFFER_CAP), so a restore can never hold more than the session it came from.
 */
export const SCROLLBACK_MAX_BYTES = 256 * 1024

/**
 * A pane id as the store mints them (`crypto.randomUUID()`), loose enough for
 * older ids but closed to every character that means something in a path.
 * This is the whole of the path confinement: an id that passes cannot contain
 * a separator, a dot or a drive colon.
 */
export function isScrollbackId(id: unknown): id is string {
    return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)
}

/** UTF-8 byte length without allocating an encoder buffer. */
export function utf8Length(s: string): number {
    let n = 0
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c < 0x80) n += 1
        else if (c < 0x800) n += 2
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
            const d = s.charCodeAt(i + 1)
            if (d >= 0xdc00 && d <= 0xdfff) {
                n += 4
                i++
            } else n += 3
        } else n += 3
    }
    return n
}

// CSI finals the restore keeps besides SGR: the cursor moves and erase the
// serialize addon itself emits for blank runs and forced wraps. None of them
// can reach the clipboard, the title, a mode, or make xterm answer the pty.
const KEPT_MOVES = new Set(["A", "B", "C", "D", "X"])

/** Index just past the string-type sequence (OSC/DCS/APC/PM/SOS) starting at `from`. */
function skipString(s: string, from: number): number {
    for (let i = from; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c === 0x07 || c === 0x9c) return i + 1
        if (c === 0x1b && s[i + 1] === "\\") return i + 2
    }
    return s.length
}

/**
 * Parse a CSI whose parameter bytes start at `from`. Returns the index past
 * its final byte, the parameter text and the final, or `end: s.length` with no
 * final when the sequence runs off the end of the string.
 */
function readCsi(s: string, from: number): { end: number; params: string; final: string } {
    let i = from
    while (i < s.length && s.charCodeAt(i) >= 0x30 && s.charCodeAt(i) <= 0x3f) i++
    const paramEnd = i
    while (i < s.length && s.charCodeAt(i) >= 0x20 && s.charCodeAt(i) <= 0x2f) i++
    if (i >= s.length) return { end: s.length, params: "", final: "" }
    const c = s.charCodeAt(i)
    // Not a valid final: treat the sequence as broken and drop it up to here.
    if (c < 0x40 || c > 0x7e) return { end: i, params: "", final: "" }
    // Intermediate bytes (`CSI ... SP q`, `CSI ! p`) make it a different
    // command from the bare final, so it never matches the kept forms below.
    const params = i > paramEnd ? "\0" : s.slice(from, paramEnd)
    return { end: i + 1, params, final: s[i] }
}

/**
 * Keep only text, CR/LF/TAB, SGR and the serializer's own cursor moves.
 *
 * An allow-list, not a deny-list: restored bytes are written into a live
 * terminal, and anything that terminal acts on - OSC 52 (clipboard), OSC 0/2
 * (title), OSC 8 (links), DECSET modes (bracketed paste, mouse, focus, alt
 * screen), DA/DSR queries whose ANSWERS xterm would type into the new shell,
 * RIS, scroll regions, window ops - is dropped, in its 7-bit and 8-bit (C1)
 * spellings alike. The serialize addon is run with modes and the alt buffer
 * excluded so this rarely has anything to remove; it runs anyway on the way
 * out of the file, which nothing guards between runs.
 */
export function sanitizeScrollback(s: string): string {
    let out = ""
    let i = 0
    while (i < s.length) {
        const c = s.charCodeAt(i)
        if (c === 0x1b) {
            const n = s[i + 1]
            if (n === "[") {
                const { end, params, final } = readCsi(s, i + 2)
                if (final === "m" && /^[0-9;:]*$/.test(params)) out += s.slice(i, end)
                else if (KEPT_MOVES.has(final) && /^\d{0,4}$/.test(params)) out += s.slice(i, end)
                i = end
            } else if (n === "]" || n === "P" || n === "_" || n === "^" || n === "X") {
                i = skipString(s, i + 2)
            } else if (n !== undefined && "()*+-./#%".includes(n)) {
                // Charset designation and friends carry one more byte.
                i += 3
            } else {
                i += 2 // two-byte escapes (RIS, DECSC/DECRC, keypad modes...) or a lone ESC
            }
            continue
        }
        if (c >= 0x80 && c <= 0x9f) {
            // 8-bit controls. xterm parses these from a JS string as readily as
            // their ESC forms, so they are removed with their payloads.
            if (c === 0x9b) i = readCsi(s, i + 1).end
            else if (c === 0x9d || c === 0x90 || c === 0x98 || c === 0x9e || c === 0x9f) i = skipString(s, i + 1)
            else i++
            continue
        }
        if (c < 0x20 || c === 0x7f) {
            if (c === 0x09 || c === 0x0a || c === 0x0d) out += s[i]
            i++
            continue
        }
        out += s[i]
        i++
    }
    return out
}

/**
 * Drop the cursor positioning the serializer appends to put the cursor back
 * where the shell left it, and any trailing blank lines. The restore appends a
 * divider after the text, which must land below it, not on a row the cursor
 * was moved back up to.
 */
export function trimRestoreTail(s: string): string {
    // A single backwards scan, not `(...)+$` regexes: those retry from every
    // start position and go quadratic on a long run of moves that is NOT at
    // the end (security review, round 6). Each step strips one trailing
    // whitespace char or one trailing kept escape; nothing is visited twice.
    let end = s.length
    for (;;) {
        if (end === 0) return ""
        const c = s.charCodeAt(end - 1)
        if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) {
            end--
            continue
        }
        const f = s[end - 1]
        if (f !== "m" && !KEPT_MOVES.has(f)) break
        // Walk back over the parameter bytes this final allows, then require `ESC [`.
        let i = end - 2
        const sgr = f === "m"
        while (i >= 0) {
            const p = s.charCodeAt(i)
            const digit = p >= 0x30 && p <= 0x39
            if (digit || (sgr && (p === 0x3b || p === 0x3a))) i--
            else break
        }
        if (i >= 1 && s[i] === "[" && s.charCodeAt(i - 1) === 0x1b && (sgr || end - 2 - i <= 4)) {
            end = i - 1
            continue
        }
        break
    }
    return s.slice(0, end)
}

/**
 * Drop blank rows above the first content, keeping that line's own indent.
 * A shell started with an inherited cursor (after a restore) paints from
 * partway down the screen, so its next snapshot opens with empty rows.
 * Linear: one forward pass.
 */
export function trimRestoreHead(s: string): string {
    let lineStart = 0
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c === 0x0a) lineStart = i + 1
        else if (c !== 0x20 && c !== 0x09 && c !== 0x0d) break
    }
    return s.slice(lineStart)
}

/**
 * Collapse every run of blank rows to one, as `cat -s` does. A restored
 * PowerShell pane came back padded with a screenful of empty rows per run:
 * ConPTY paints the whole screen, so a snapshot taken while the prompt sat
 * partway down (an inherited cursor, a resize repaint) keeps every row under
 * and above it. A run of empty rows carries nothing a restore exists to show;
 * one is kept so output that was separated stays separated. A row is blank
 * when it holds only spaces, tabs and CR - a row with an SGR is kept, since
 * dropping it would drop the colour change it makes. Linear: one pass.
 */
export function squeezeBlankRows(s: string): string {
    let out = ""
    let lineStart = 0
    let blankRun = 0
    for (let i = 0; i <= s.length; i++) {
        if (i < s.length && s.charCodeAt(i) !== 0x0a) continue
        // [lineStart, i) is one row; i is its LF (or the end of the text).
        let blank = true
        for (let j = lineStart; j < i; j++) {
            const c = s.charCodeAt(j)
            if (c !== 0x20 && c !== 0x09 && c !== 0x0d) {
                blank = false
                break
            }
        }
        blankRun = blank ? blankRun + 1 : 0
        if (blankRun <= 1) out += s.slice(lineStart, i < s.length ? i + 1 : i)
        lineStart = i + 1
    }
    return out
}

/** Index in `s` past any escape sequence that straddles `at`, so a cut never starts mid-sequence. */
function safeCut(s: string, at: number): number {
    let cut = at
    const esc = s.lastIndexOf("\x1b", cut - 1)
    if (esc !== -1 && cut - esc < 64 && s[esc + 1] === "[") {
        const { end } = readCsi(s, esc + 2)
        if (end > cut) cut = end
    }
    // Never start on the low half of a surrogate pair.
    const c = s.charCodeAt(cut)
    if (c >= 0xdc00 && c <= 0xdfff) cut++
    return cut
}

/**
 * Keep the newest `maxLines` lines and at most `maxBytes` UTF-8 bytes. Oldest
 * output goes first - it is the newest output (the error, the last prompt) a
 * restore exists to show. A single line over the byte cap keeps its tail.
 */
export function capScrollback(s: string, maxLines = SCROLLBACK_MAX_LINES, maxBytes = SCROLLBACK_MAX_BYTES): string {
    if (maxLines <= 0 || maxBytes <= 0) return ""
    let lines = s.split("\n")
    if (lines.length > maxLines) lines = lines.slice(lines.length - maxLines)
    let text = lines.join("\n")
    let bytes = utf8Length(text)
    if (bytes <= maxBytes) return text
    // Drop whole lines from the top while that is enough.
    let start = 0
    while (bytes > maxBytes) {
        const nl = text.indexOf("\n", start)
        if (nl === -1) break
        bytes -= utf8Length(text.slice(start, nl + 1))
        start = nl + 1
    }
    text = text.slice(start)
    if (bytes <= maxBytes) return text
    // One line longer than the cap: keep its tail, counted back from the end.
    let cut = text.length
    let kept = 0
    while (cut > 0) {
        const lo = text.charCodeAt(cut - 1)
        const pair = lo >= 0xdc00 && lo <= 0xdfff && cut > 1
        const step = pair ? 2 : 1
        const w = utf8Length(text.slice(cut - step, cut))
        if (kept + w > maxBytes) break
        kept += w
        cut -= step
    }
    return text.slice(safeCut(text, cut))
}

/** What the renderer sends to main: sanitised, tail-trimmed, capped. "" = nothing worth keeping. */
export function prepareForDisk(serialized: string): string {
    // Cap before the tail trim, so no later step ever sees more than the cap.
    return trimRestoreHead(trimRestoreTail(squeezeBlankRows(capScrollback(sanitizeScrollback(serialized)))))
}

/**
 * Re-assert faint (SGR 2) after EVERY SGR in the body, as a separate
 * sequence. The restored text keeps its colours - a red error is still red -
 * but never reaches full intensity, so it cannot be mistaken for output from
 * the shell now running.
 *
 * Deliberately not parsed: an earlier version looked for the parameters that
 * end faint (0, empty, 22) and was beaten by colon-form resets (`ESC[0:1m`,
 * `ESC[:m`) that xterm reads as SGR 0 - review S1, reachable through a planted
 * file. Whatever a sequence does, the one after it turns faint back on. A
 * separate sequence, not `;2` appended inside, because `38;5` + `;2` would be
 * colour 2, not faint.
 */
export function enforceFaint(s: string): string {
    return s.replace(/\x1b\[[0-9;:]*m/g, (seq) => `${seq}\x1b[2m`)
}

export const RESTORED_HEADING = "Restored output from your last run"
/** The heading when the saved text spans more than one run (see `combineRuns`). */
export const RESTORED_HEADING_MANY = "Restored output from earlier runs"
export const RESTORED_FOOTER = "New session"
/** The rule between runs, as plain text, both inside saved text and under the block. */
export const SESSION_RULE = `── ${RESTORED_FOOTER} ──`

/**
 * The next snapshot for a pane that was restored this run: what it restored,
 * a rule, then this run's own output - so opening DevDeck and closing it again
 * does not replace yesterday's error with one bare prompt. The caps keep the
 * newest, so older runs fall off the top like any scrollback. Both inputs are
 * already prepared; the result is re-capped.
 */
export function combineRuns(previous: string, current: string): string {
    if (!previous) return current
    if (!current) return previous
    return prepareForDisk(`${previous}\x1b[0m\r\n${SESSION_RULE}\r\n${current}`)
}

/**
 * The block written into a restored shell pane before its new shell starts:
 * a heading, the old output faint, then a rule naming where the live session
 * begins. The rule matters more than the heading - a pane opens scrolled to
 * the bottom, so the heading of 5,000 restored lines is off-screen, and the
 * footer is what sits directly above the new prompt.
 *
 * Fixed-width rules rather than full-width: a pane resized narrower would
 * reflow a full-width rule onto two lines.
 *
 * "" when there is nothing to restore, so a pane with no saved output looks
 * exactly as it did before this feature.
 */
export function restoredBlock(saved: string): string {
    // Squeezed here as well as on the way to disk: files written before the
    // squeeze existed still hold their blank screenfuls.
    const body = trimRestoreHead(trimRestoreTail(squeezeBlankRows(capScrollback(sanitizeScrollback(saved)))))
    if (!body) return ""
    const heading = body.includes(`\n${SESSION_RULE}\r`) ? RESTORED_HEADING_MANY : RESTORED_HEADING
    return (
        `\x1b[0m── ${heading} ──\r\n` +
        `\x1b[0;2m${enforceFaint(body)}\x1b[0m\r\n` +
        `\x1b[0m${SESSION_RULE}\r\n`
    )
}

/** The one line a pane shows when a saved buffer exists but could not be read. */
export const RESTORE_UNREADABLE_LINE = "\x1b[0;2m(Couldn't read the saved output from your last run.)\x1b[0m\r\n"

/**
 * When a dirty pane is snapshotted: once output has been quiet, or has streamed
 * for too long. What a hard kill loses is bounded by quiet + one renderer tick
 * (CAPTURE_TICK_MS) + main's write delay (main/scrollback FLUSH_MS); at
 * 2000 + 1000 + 2000 a kill 3 s after the last output lost it (audit2 QA).
 * Streaming output is still capped by CAPTURE_MAX_WAIT_MS, so a shorter quiet
 * costs one snapshot per pause, not one per line.
 */
export const CAPTURE_QUIET_MS = 750
/** How often the renderer checks its dirty panes against the rule above. */
export const CAPTURE_TICK_MS = 250
export const CAPTURE_MAX_WAIT_MS = 15000

export interface DirtyMark {
    /** First output since the last snapshot. */
    first: number
    /** Most recent output. */
    last: number
}

export function dueForCapture(m: DirtyMark, now: number, quietMs = CAPTURE_QUIET_MS, maxWaitMs = CAPTURE_MAX_WAIT_MS): boolean {
    return now - m.last >= quietMs || now - m.first >= maxWaitMs
}

/** What main answers a restore read with. Three states, rendered three ways. */
export type ScrollbackRead =
    | { kind: "none" } // nothing saved, the pane has a session this run, or keeping is off
    | { kind: "text"; text: string }
    | { kind: "unreadable" } // a saved file exists and could not be read
