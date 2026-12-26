/**
 * How far to slide a popover sideways so it stays inside the window.
 *
 * The deck's popovers are anchored with CSS (`left: 0` under their button), and
 * the Scripts popover hangs off a button near the right end of the bar: at the
 * default 1384px window 122px of it, half, was off-screen, with its add button
 * unreachable. CSS cannot know where the anchor sits, so the popover is measured
 * once laid out and shifted by this amount.
 *
 * `left`/`right` are the popover's edges BEFORE any shift. The right edge wins
 * first; a popover wider than the window is pinned to the left edge instead, so
 * its start - the title and the first rows - is what stays readable.
 */
export function horizontalShift(left: number, right: number, viewportWidth: number, edge = 8): number {
    let dx = 0
    if (right > viewportWidth - edge) dx = viewportWidth - edge - right
    if (left + dx < edge) dx = edge - left
    return dx
}
