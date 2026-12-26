/**
 * Small terminal-view decisions kept out of the component (audit2 TERMINAL-8/9).
 */

/**
 * What the find bar says about the last search. xterm reports a count capped
 * at its own search limit and `resultIndex` -1 when it found matches but none
 * is selected; a count of 0 is "No matches", which used to be silence.
 */
export function findStatusText(r: { index: number; count: number }): string {
    if (r.count <= 0) return "No matches"
    if (r.index < 0) return `${r.count} match${r.count === 1 ? "" : "es"}`
    return `${r.index + 1} of ${r.count}`
}

/** How long typing in the find box must pause before it searches. */
export const FIND_LIVE_DEBOUNCE_MS = 150

/**
 * The query a find-as-you-type search should run, or null for none. Only the
 * empty box is skipped: a space is a real thing to look for in a terminal.
 */
export function liveFindQuery(query: string): string | null {
    return query.length > 0 ? query : null
}

/**
 * The sideways scroll a wheel event should give the tab strip: a vertical
 * wheel turned horizontal, a horizontal one (trackpad) left to the browser.
 */
export function stripWheelDelta(deltaX: number, deltaY: number): number {
    if (Math.abs(deltaX) >= Math.abs(deltaY)) return 0
    return deltaY
}
