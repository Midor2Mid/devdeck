/**
 * Where a floating surface (a tooltip, a popover, a menu) goes, given the
 * control it hangs off, its own measured size and the window.
 *
 * One function for every floating surface, because each of them used to do its
 * own sum and most did only half of it: the tooltip centred itself on the
 * control and never looked at the window, so a control near an edge had its tip
 * cut off by up to 86px ("n project · npm run dev"); the menus flipped vertically
 * but some never clamped sideways. The rule here is the whole of it:
 *
 *  1. Put it on the preferred side, `gap` px from the anchor.
 *  2. If that side has no room and the opposite side has more, flip.
 *  3. Clamp both axes so the box stays `edge` px inside the window; a box larger
 *     than the window is pinned to the top/left edge, so its start - the first
 *     words, the first rows - is what stays readable.
 */
export type Side = "top" | "bottom" | "left" | "right"
/** Cross-axis alignment: centred on the anchor, or flush with its start/end edge. */
export type Align = "center" | "start" | "end"

export interface Box {
    left: number
    top: number
    right: number
    bottom: number
}

export interface Placement {
    left: number
    top: number
    /** The side actually used, after any flip. */
    side: Side
}

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" }

export function placeFloating(
    anchor: Box,
    size: { width: number; height: number },
    viewport: { width: number; height: number },
    opts: { side?: Side; align?: Align; gap?: number; edge?: number } = {}
): Placement {
    const { side: want = "bottom", align = "center", gap = 8, edge = 8 } = opts
    // Room on each side, measured from the anchor to the window edge.
    const room: Record<Side, number> = {
        top: anchor.top - edge,
        bottom: viewport.height - edge - anchor.bottom,
        left: anchor.left - edge,
        right: viewport.width - edge - anchor.right
    }
    const need = (s: Side): number => (s === "top" || s === "bottom" ? size.height : size.width) + gap
    let side = want
    if (room[want] < need(want) && room[OPPOSITE[want]] > room[want]) side = OPPOSITE[want]

    let left: number
    let top: number
    if (side === "top" || side === "bottom") {
        top = side === "bottom" ? anchor.bottom + gap : anchor.top - gap - size.height
        const w = anchor.right - anchor.left
        left =
            align === "start"
                ? anchor.left
                : align === "end"
                  ? anchor.right - size.width
                  : anchor.left + w / 2 - size.width / 2
    } else {
        left = side === "right" ? anchor.right + gap : anchor.left - gap - size.width
        const h = anchor.bottom - anchor.top
        top =
            align === "start"
                ? anchor.top
                : align === "end"
                  ? anchor.bottom - size.height
                  : anchor.top + h / 2 - size.height / 2
    }
    return {
        left: clamp(left, size.width, viewport.width, edge),
        top: clamp(top, size.height, viewport.height, edge),
        side
    }
}

/** Keep [start, start+len] inside [edge, extent-edge]; too long pins to `edge`. */
function clamp(start: number, len: number, extent: number, edge: number): number {
    return Math.max(edge, Math.min(start, extent - edge - len))
}
