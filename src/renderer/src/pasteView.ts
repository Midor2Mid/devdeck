/**
 * How many lines of a paste the confirm bar's one-line preview does NOT show.
 *
 * The preview is the first line with something on it (shared/termClipboard's
 * `pasteQuestion`), so this counts every line after that one, blank lines
 * included - they are still Enter presses in a shell that runs each line. A
 * trailing newline ends the last line rather than adding an empty one, the
 * same rule `pasteLineCount` uses.
 */
export function pasteMoreLines(text: string): number {
    const lines = text.split(/\r\n|\r|\n/)
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop()
    const first = lines.findIndex((l) => /\S/.test(l))
    if (first < 0) return 0
    return lines.length - first - 1
}
