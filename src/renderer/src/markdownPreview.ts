/*
 * When the Markdown preview and word count are computed. Free of React and
 * Monaco so it runs in node tests; EditorPanel holds the state.
 *
 * perf-2027-01-04: the preview re-parsed and re-sanitised the whole file on
 * every keystroke, even in Edit mode where nothing showed it - 123-250 ms a key
 * at 200 KB, 255-770 at 500 KB - and opening a 1.9 MB file in Split blocked
 * the window for 1-4 s and built 431k DOM nodes.
 */

export type MdMode = "edit" | "split" | "preview"

/** How long typing must pause before the preview and word count catch up. */
export const MD_SETTLE_MS = 250

/**
 * Above this many characters a Markdown file opens in Edit, not Split.
 * 500 KB took 0.4-1.0 s to render, 1.9 MB 1.0-3.8 s; a README or CHANGELOG
 * (20-200 KB) stays under it and keeps the default.
 */
export const MD_PREVIEW_MAX_CHARS = 300_000

/** Whether a Markdown file is too large to render a preview on open. Pure. */
export function isLargeMarkdown(chars: number): boolean {
    return chars > MD_PREVIEW_MAX_CHARS
}

/**
 * The mode a Markdown tab shows: the user's chosen mode, except that a file
 * that was large when it opened (`held`) shows Edit until the user picks a
 * mode for it. The preview stays one click away, but the click and the wait
 * are theirs. Decided at open, not per keystroke, so typing across the line
 * never swaps the view out from under the cursor. Pure.
 */
export function effectiveMdMode(chosen: MdMode, held: boolean): MdMode {
    return held ? "edit" : chosen
}

/** Whether the preview HTML is needed at all: only when it is on screen. Pure. */
export function needsPreview(mode: MdMode): boolean {
    return mode !== "edit"
}

/**
 * How long to wait before the settled copy takes `path`'s text. MD_SETTLE_MS
 * only while typing: the same file, with unsaved edits. A different file (a
 * tab switch) or a clean buffer (a reload from disk) takes its text at once,
 * so neither shows the last text's count or preview for 250 ms. Pure.
 */
export function settleDelay(settledPath: string | null, path: string, dirty: boolean): number {
    return settledPath === path && dirty ? MD_SETTLE_MS : 0
}

/**
 * What a click on a mode button does: the panel's next mode, and whether the
 * file stays held. Clicking a held file's own view (Edit) changes nothing:
 * the hold already shows Edit, while setting the panel-wide mode would strip
 * the preview from every other Markdown tab, and releasing the hold alone
 * would flip this file to the panel's Split. Any other pick is the panel's
 * new mode and releases the hold. Pure.
 */
export function pickMdMode(chosen: MdMode, held: boolean, picked: MdMode): { mode: MdMode; held: boolean } {
    if (held && picked === effectiveMdMode(chosen, held)) return { mode: chosen, held: true }
    return { mode: picked, held: false }
}

/** Word count and reading time (200 words a minute, at least 1). Pure. */
export function wordStats(text: string): { words: number; minutes: number } {
    const words = text.trim().split(/\s+/).filter(Boolean).length
    return { words, minutes: Math.max(1, Math.round(words / 200)) }
}
