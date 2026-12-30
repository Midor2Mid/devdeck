/**
 * Resizing split panes from the keyboard.
 *
 * The divider between two panes is Allotment's sash: 8px wide, not focusable,
 * no role and no name, so a keyboard-only user could make panes
 * (Ctrl+Shift+\) and never size them - a 3-pane tab at 900x600 left each
 * about 450x200 (ux 2027-01-05 #5). Two ways in, one rule for both:
 *
 * - Tab to a divider (`role="separator"`) and press the arrows along its axis.
 * - From the focused pane, Ctrl+Alt+Shift+arrow moves that pane's divider in
 *   the arrow's direction, Windows Terminal's model of "resize toward".
 *
 * Pure, so the geometry is pinned by tests/splitKeys.test.ts.
 */

export type Arrow = "left" | "right" | "up" | "down"

/** One keyboard step, as a share of the split's length. */
export const SASH_STEP = 0.05

/** A pane never shrinks below Allotment's own `minSize` on the panes. */
export const PANE_MIN = 120

/** Does `arrow` run along a split laid out as `dir` ("row" = side by side)? */
export function arrowAlong(dir: "row" | "col", arrow: Arrow): boolean {
    return dir === "row" ? arrow === "left" || arrow === "right" : arrow === "up" || arrow === "down"
}

/**
 * Which divider the focused pane's chord moves, and which way.
 *
 * `index` is the pane's (or its branch's) position among `count` children.
 * Right/Down move the divider on the pane's far edge, or its near edge when it
 * is the last pane; Left/Up the near edge, or the far edge for the first pane.
 * Either way the divider travels in the arrow's direction. `sign` is +1 when
 * the divider moves toward the end (right/down), -1 toward the start.
 * Null when the arrow is across the split: the caller tries the next split up.
 */
export function sashForArrow(
    dir: "row" | "col",
    index: number,
    count: number,
    arrow: Arrow
): { sash: number; sign: 1 | -1 } | null {
    if (count < 2 || !arrowAlong(dir, arrow)) return null
    const forward = arrow === "right" || arrow === "down"
    if (forward) return { sash: index < count - 1 ? index : index - 1, sign: 1 }
    return { sash: index > 0 ? index - 1 : 0, sign: -1 }
}

/**
 * Sizes after moving divider `sash` (between panes `sash` and `sash + 1`) by
 * `delta` pixels. Only those two panes change, and neither goes under `min`:
 * the move is clamped, never refused, so a held arrow walks up to the limit.
 * Returns the input unchanged when the divider does not exist.
 */
export function moveSash(sizes: readonly number[], sash: number, delta: number, min = PANE_MIN): number[] {
    if (sash < 0 || sash >= sizes.length - 1) return [...sizes]
    const a = sizes[sash]
    const b = sizes[sash + 1]
    // Clamp against both panes, but never past where they already are when a
    // pane is already under the floor (a narrow window): no move then grows it.
    const lo = Math.min(0, min - a)
    const hi = Math.max(0, b - min)
    const d = Math.max(lo, Math.min(hi, delta))
    const out = [...sizes]
    out[sash] = a + d
    out[sash + 1] = b - d
    return out
}

/** Where divider `sash` sits along its split, as a whole percentage (aria-valuenow). */
export function sashPercent(sizes: readonly number[], sash: number): number {
    const total = sizes.reduce((n, s) => n + s, 0)
    if (total <= 0) return 50
    const before = sizes.slice(0, sash + 1).reduce((n, s) => n + s, 0)
    return Math.round((before / total) * 100)
}

/** The arrow a key event names, or null. */
export function arrowOf(key: string): Arrow | null {
    switch (key) {
        case "ArrowLeft":
            return "left"
        case "ArrowRight":
            return "right"
        case "ArrowUp":
            return "up"
        case "ArrowDown":
            return "down"
        default:
            return null
    }
}
