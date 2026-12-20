// Naming for saved layouts (workspace presets). Pure - unit-tested in isolation.

/** Longest layout name kept; it is a menu label. */
export const MAX_LAYOUT_NAME = 60

/**
 * The default name for a new layout: the smallest "Layout N" not already used
 * in this project. Counting the existing presets (the old rule) reissued a name
 * after a delete - with "Layout 1" and "Layout 3" saved, the next was a second
 * "Layout 3", and the menu then offered two identical Open rows.
 */
export function nextLayoutName(existing: string[]): string {
    const taken = new Set(existing)
    for (let n = 1; ; n++) if (!taken.has(`Layout ${n}`)) return `Layout ${n}`
}

/** A typed name as stored: trimmed, single-line, capped; blank = use `fallback`. */
export function cleanLayoutName(raw: string | null | undefined, fallback: string): string {
    // eslint-disable-next-line no-control-regex
    const clean = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_LAYOUT_NAME).trim()
    return clean || fallback
}
