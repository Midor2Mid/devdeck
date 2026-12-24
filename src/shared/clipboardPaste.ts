/**
 * What the terminal's paste path gets back from main's clipboard read.
 * Contract between main (src/main/clipboardRead.ts) and the renderer
 * (TerminalPane). See .superpowers/loop/round-9-spec.md.
 */

/** Largest paste the terminal accepts, in UTF-8 bytes. Larger is refused, never truncated. */
export const TERMINAL_PASTE_MAX_BYTES = 5 * 1024 * 1024

export type ClipboardPaste =
    /** UTF-16 string as read; NOT sanitized (the renderer strips control sequences). */
    | { kind: "text"; text: string }
    /** Absolute Windows paths, unquoted, at least one. */
    | { kind: "files"; paths: string[] }
    /** A PNG main just wrote under os.tmpdir()/devdeck-paste/. */
    | { kind: "image"; path: string }
    /** Nothing pasteable: the renderer does nothing and shows no toast. */
    | { kind: "empty" }
    | { kind: "error"; reason: "unreadable" | "too-large" | "image-failed" }

/**
 * Main -> renderer (`pty:pasteCancelled`): a paced paste into pty `id` was cut
 * short by later input (main/ptyWriteQueue.ts). `droppedBytes` UTF-8 bytes of
 * it never reached the program, including any submit (CR) that followed it;
 * `totalBytes` is the whole write. `consumedKey` is true when the input that
 * stopped the paste was itself dropped - every input except exactly "\x03",
 * which is written after the paste is closed. `inputKind` says what that
 * input looked like (main/ptyWriteQueue.ts `inputKindOf`) so the toast can name
 * it. Never sent for a pane that exited or was killed.
 */
export interface PasteCancelled {
    id: string
    droppedBytes: number
    totalBytes: number
    consumedKey: boolean
    inputKind: PasteInputKind
}

/**
 * "key": one character, control character or key escape sequence. "paste": a
 * bracketed or pace-sized write. "other": anything else (an approval token, a
 * reply line, a short prompt).
 */
export type PasteInputKind = "key" | "paste" | "other"

/**
 * Main -> renderer (`pty:pasting`): pty `id` started (true) or stopped (false)
 * pacing out a paste. While true, main CONSUMES any input to that pty except
 * exactly "\x03", so a desktop sender that reports what it sent (approval
 * buttons, broadcast) refuses instead of claiming a send that will be dropped.
 */
export interface PastingState {
    id: string
    pasting: boolean
}
