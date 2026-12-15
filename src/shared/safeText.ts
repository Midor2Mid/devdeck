/**
 * Text that is about to be typed into a terminal, or that came from a model and
 * may later be: strip the characters that are not text.
 *
 * **Why this exists.** A Task-board card's title is written raw into an agent
 * CLI's pty followed by "\r" (store.ts `promptWhenReady`). An Ideas title is
 * model output, and the Market agent reads web pages, so a page could put
 * `ESC [ Z` (Shift+Tab: Claude Code's permission-mode cycle) or other escape
 * sequences into a title, and dispatch would type them. Removing every C0/C1
 * control, DEL and invisible format character (bidi overrides, zero-width
 * characters, the soft hyphen) leaves the escape sequence as inert printable
 * text ("[Z") and nothing that a terminal acts on.
 *
 * ZWNJ (U+200C) and ZWJ (U+200D) are kept: they have no terminal meaning, and
 * removing them alters emoji sequences and Persian/Indic text in every card.
 */

/** C0 controls except tab/newline/CR, DEL, C1 controls, and Unicode format characters except ZWNJ/ZWJ. */
const NOT_TEXT = /(?![\u200c\u200d])[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}]/gu

/**
 * Remove non-text characters, keep line structure: CR/CRLF and the Unicode
 * line/paragraph separators become "\n", tab stays.
 */
export function cleanText(s: string): string {
    return s.replace(NOT_TEXT, "").replace(/\r\n?|[\u2028\u2029]/g, "\n")
}

/** `cleanText`, then every run of whitespace (newlines included) becomes one space; trimmed. */
export function cleanLine(s: string): string {
    return cleanText(s).replace(/\s+/g, " ").trim()
}

/**
 * A one-line title that also cannot open with a sigil an agent CLI acts on:
 * Claude Code reads a leading "!" as bash mode, "/" as a slash command and "#"
 * as a memory write, and other CLIs have their own. A title starts at its first
 * letter or digit. Empty when nothing is left.
 */
export function cleanTitle(s: string): string {
    return cleanLine(s).replace(/^[^\p{L}\p{N}]+/u, "")
}
