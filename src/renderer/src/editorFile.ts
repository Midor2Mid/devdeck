import { ipcMessage } from "../../shared/ipcError"
import type { ConfirmChoice } from "./confirm"

/**
 * The Editor's file-level decisions, out of the component so they can be
 * tested without a renderer: the byte-order mark round trip, the sentence a
 * failed open shows, and what closing a tab with unsaved edits does.
 */

const BOM = "\uFEFF"

/**
 * Split a leading UTF-8 byte-order mark off a file's text. Windows PowerShell 5
 * writes one by default, and left in the buffer Monaco draws it as a boxed
 * glyph before line 1. The flag travels with the buffer so a save puts it back:
 * the file on disk keeps the encoding it had.
 */
export function splitBom(text: string): { text: string; bom: boolean } {
    return text.startsWith(BOM) ? { text: text.slice(1), bom: true } : { text, bom: false }
}

/** The text to write for a buffer opened with (or without) a BOM. Pure. */
export function joinBom(text: string, bom: boolean | undefined): string {
    return bom && !text.startsWith(BOM) ? BOM + text : text
}

/**
 * The sentence an open failure shows: Electron's IPC wrapper removed,
 * and for the two refusals the editor makes on purpose (too large, binary) the
 * next step named, because the file is fine and the user still wants it open.
 */
export function editorErrorText(err: unknown, name?: string): string {
    const msg = ipcMessage(err, "Couldn't open this file.")
    const what = name ?? "This file"
    const size = /^File too large to open \((\d+) KB\)/.exec(msg)
    if (size) return `${what} is ${size[1]} KB, over the editor's 2 MB limit. Open it in another editor.`
    if (msg.startsWith("Binary file")) return `${what} is a binary file, so the text editor won't open it. Open it in the app that made it.`
    return msg
}

/**
 * The sentence a failed SAVE shows. Separate from `editorErrorText` because the
 * same errno means something else on open: "was not saved" after a refused
 * read would be a claim about an action that never happened.
 *
 * A write error arrives as Node's text, which names the atomic-write temp file
 * (`x.txt.36992.be84e2f0.tmp`) - a DevDeck internal the user never made. The
 * code is the fact; the sentence says what it means for the edits.
 */
export function editorSaveErrorText(err: unknown, name?: string): string {
    const msg = ipcMessage(err, "Couldn't save this file.")
    const what = name ?? "This file"
    const code = /^(EPERM|EACCES|EROFS|EBUSY|ENOSPC|ENOENT)\b/.exec(msg)?.[1]
    if (code === "EPERM" || code === "EACCES" || code === "EROFS")
        return `${what} is read-only or locked, so it was not saved. Your edits are still in the tab - clear the read-only flag, or copy them out.`
    if (code === "EBUSY") return `${what} is open in another program, so it was not saved. Your edits are still in the tab.`
    if (code === "ENOSPC") return `The disk is full, so ${what} was not saved. Your edits are still in the tab.`
    if (code === "ENOENT") return `${what}'s folder no longer exists, so it was not saved. Your edits are still in the tab.`
    return msg
}

/**
 * A file name short enough for a dialog title: the middle goes, so both the
 * start and the extension stay readable. Unchanged when it already fits. Pure.
 */
export function shortFileName(name: string, max = 40): string {
    const chars = [...name]
    if (chars.length <= max) return name
    const tail = Math.min(12, Math.floor((max - 1) / 2))
    return chars.slice(0, max - 1 - tail).join("") + "…" + chars.slice(chars.length - tail).join("")
}

/**
 * Whether a tab may close, asking first when it holds unsaved edits.
 *
 * Closing used to filter the tab out without reading `dirty`, so the one place
 * edits live was the one place that dropped them silently. A clean tab closes;
 * a dirty one closes on Discard, or on Save only if the save went through - a
 * refused save (changed on disk, a write error) keeps the tab and its edits.
 */
export async function settleDirtyClose(
    dirty: boolean,
    ask: () => Promise<ConfirmChoice>,
    save: () => Promise<boolean>
): Promise<boolean> {
    if (!dirty) return true
    const answer = await ask()
    if (answer === "cancel") return false
    if (answer === "alt") return true
    return save()
}
