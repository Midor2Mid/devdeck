/**
 * The grid sizes a pty's kept buffer was printed at (audit2 TERMINAL-6).
 *
 * Main keeps one raw buffer per session, and two things re-parse it into a
 * fresh xterm: the snapshot that becomes next run's "Restored output", and a
 * pane remounting onto a live session. Both used to parse the whole buffer at
 * the pty's CURRENT size. That is wrong for ConPTY, which answers every resize
 * by repainting its whole screen: `ESC[H`, then one line per row of the NEW
 * size, each ended by CRLF. Parsed at a different size, a repaint taller than
 * the parsing grid scrolls its top rows into scrollback - so one `echo BOTTOM`
 * became nine copies after nine resizes, and a narrower parse wrapped the
 * repaint's cursor moves into garbage (`echoPS C:\…echoPS C:\…`). Measured: a
 * pane resized three times kept "BOTTOM" ten times in its raw buffer while
 * the live xterm, which had been resized in step, showed it once.
 *
 * So main records where in the buffer each resize happened, and the parse
 * replays the buffer in those pieces, resizing between them exactly as the
 * live xterm was. Pure: no electron, no xterm.
 */

/** "From buffer offset `at` on, the pty was `cols` x `rows`." */
export interface SizeMark {
    at: number
    cols: number
    rows: number
}

/** A run of the buffer that was printed at one size. */
export interface SizedChunk {
    data: string
    cols: number
    rows: number
}

/**
 * The marks after a resize at buffer offset `at`. A resize at the same offset
 * as the last mark replaces it (nothing was printed at the size in between),
 * and a resize to the size already in force adds nothing.
 */
export function noteResize(log: readonly SizeMark[], at: number, cols: number, rows: number): SizeMark[] {
    const last = log[log.length - 1]
    if (last && last.cols === cols && last.rows === rows) return [...log]
    if (last && last.at >= at) {
        const out = log.slice(0, -1)
        const prev = out[out.length - 1]
        // Collapsing can make the mark redundant with the one before it.
        if (prev && prev.cols === cols && prev.rows === rows) return out
        return [...out, { at, cols, rows }]
    }
    return [...log, { at, cols, rows }]
}

/**
 * The marks after `removed` characters were dropped from the buffer's head.
 * Marks that fall off are collapsed into one at 0: the oldest bytes still
 * kept were printed at the size the last dropped mark set.
 */
export function trimSizeLog(log: readonly SizeMark[], removed: number): SizeMark[] {
    if (removed <= 0) return [...log]
    let base: SizeMark | null = null
    const kept: SizeMark[] = []
    for (const m of log) {
        const at = m.at - removed
        if (at <= 0) base = { at: 0, cols: m.cols, rows: m.rows }
        else kept.push({ at, cols: m.cols, rows: m.rows })
    }
    return base ? [base, ...kept] : kept
}

/**
 * `buffer` cut at the marks. Bytes before the first mark (or every byte, with
 * no marks) take `fallback`. Empty chunks are kept when they carry a size
 * change, because the resize itself is what makes the next chunk parse right.
 */
export function chunksBySize(
    buffer: string,
    log: readonly SizeMark[] | undefined,
    fallback: { cols: number; rows: number }
): SizedChunk[] {
    const marks = (log ?? []).filter((m) => m.at >= 0 && m.at <= buffer.length).sort((a, b) => a.at - b.at)
    if (marks.length === 0) return [{ data: buffer, ...fallback }]
    const out: SizedChunk[] = []
    if (marks[0].at > 0) out.push({ data: buffer.slice(0, marks[0].at), ...fallback })
    for (let i = 0; i < marks.length; i++) {
        const end = i + 1 < marks.length ? marks[i + 1].at : buffer.length
        out.push({ data: buffer.slice(marks[i].at, end), cols: marks[i].cols, rows: marks[i].rows })
    }
    return out
}

/**
 * The Windows build ConPTY reports itself as, for xterm's `windowsPty` option,
 * from `process.getSystemVersion()` ("10.0.22621"). Undefined off Windows or
 * when the string does not have a build number: xterm then keeps its default
 * (non-Windows) behaviour, which is what it did before this existed.
 */
export function windowsBuildOf(platform: string, version: string | undefined): number | undefined {
    if (platform !== "win32" || !version) return undefined
    const m = /^\d+\.\d+\.(\d+)/.exec(version)
    const n = m ? Number(m[1]) : NaN
    return Number.isInteger(n) && n > 0 ? n : undefined
}
