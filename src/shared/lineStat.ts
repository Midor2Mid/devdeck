/**
 * One changed file's size for the Changes window: lines added/removed,
 * `"binary"` when git has no line view, `null` when it could not be counted.
 * Shared by main (gitNumstat.ts, which counts) and the renderer (which draws).
 */
export type LineStat = { add: number; del: number } | "binary" | null
