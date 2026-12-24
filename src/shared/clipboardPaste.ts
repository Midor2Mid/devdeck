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
 * which is written after the paste is closed. Never sent for a pane that
 * exited or was killed.
 */
export interface PasteCancelled {
    id: string
    droppedBytes: number
    totalBytes: number
    consumedKey: boolean
}
