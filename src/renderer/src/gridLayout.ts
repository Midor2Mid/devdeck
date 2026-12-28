/**
 * Terminal grid geometry. The grid is `repeat(auto-fit, minmax(MIN, 1fr))`, so
 * the column count is the browser's; these reproduce it to size the last card.
 */
export const GRID_MIN_COL = 380
export const GRID_GAP = 10
export const GRID_PAD = 10

/** Columns auto-fit lays out for a container `width` px wide (at least 1). Pure. */
export function gridColumns(width: number, min = GRID_MIN_COL, gap = GRID_GAP, pad = GRID_PAD): number {
    const inner = width - pad * 2
    return Math.max(1, Math.floor((inner + gap) / (min + gap)))
}

/**
 * How many columns the last card spans so the last row has no hole: 7 cards in
 * 3 columns left two empty cells beside the seventh. auto-fit already collapses
 * empty tracks when there are fewer cards than columns, so then it is 1. Pure.
 */
export function lastCardSpan(count: number, cols: number): number {
    if (count <= cols || cols <= 1) return 1
    const rem = count % cols
    return rem === 0 ? 1 : cols - rem + 1
}
