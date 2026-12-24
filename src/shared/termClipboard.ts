/**
 * The terminal's copy/paste decisions, kept out of TerminalPane so they can be
 * tested without a renderer. TerminalPane's key handler is a thin switch over
 * `classifyKey`, and every paste route funnels through `planPaste`.
 * See .superpowers/loop/round-9-spec.md (C1-C9).
 */
import type { ClipboardPaste } from "./clipboardPaste"

/** The parts of a KeyboardEvent the decision reads - a plain object in tests. */
export interface KeyLike {
    type: string
    code: string
    key: string
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
    metaKey: boolean
}

/**
 * - `copy`    copy the selection; never reaches the pty (no `\x03`).
 * - `paste`   run the app's single paste path; the native paste is cancelled.
 * - `app`     an app chord: xterm must not encode it, the DOM event still bubbles.
 * - `pass`    xterm handles it as usual.
 * - `swallow` nothing happens (Ctrl+Shift+C with nothing selected).
 */
export type KeyAction = "copy" | "paste" | "app" | "pass" | "swallow"

const BRACKET_MARKERS = /\x1b\[20[01]~/g

/**
 * Removes every bracketed-paste start/end marker and nothing else. A pasted
 * `ESC[201~` would close the bracket xterm wraps around the paste, and the
 * rest of the clipboard would run as typed input. Repeated until stable so
 * that removing one marker cannot splice its neighbours into a new one.
 */
export function sanitizePaste(text: string): string {
    let out = text
    for (;;) {
        const next = out.replace(BRACKET_MARKERS, "")
        if (next === out) return out
        out = next
    }
}

/** Paths as a shell argument list: one space apart, quoted only when they contain whitespace. */
export function formatPastedPaths(paths: string[]): string {
    return paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" ")
}

const GUTTER_L = "\u2502 "
const GUTTER_R = " \u2502"

/**
 * A selection as it should land on the clipboard. Trailing spaces (xterm pads
 * a selected row to the grid width) are trimmed per line. Claude Code's box
 * gutter - `│ ` on the left, ` │` on the right - is stripped only when EVERY
 * non-empty line of a multi-line selection has both: a strict rule, so a table
 * where only some rows carry a box character is never altered. Line endings
 * are kept as they were.
 */
export function cleanCopy(text: string): string {
    // Odd indices are the separators, kept verbatim.
    const parts = text.split(/(\r\n|\r|\n)/)
    const lines: string[] = []
    for (let i = 0; i < parts.length; i += 2) lines.push(parts[i].replace(/ +$/, ""))
    const nonEmpty = lines.filter((l) => l.length > 0)
    const boxed =
        nonEmpty.length >= 2 &&
        nonEmpty.every((l) => l.length >= 3 && l.startsWith(GUTTER_L) && l.endsWith(GUTTER_R))
    const out = boxed
        ? lines.map((l) => (l.length === 0 ? l : l.slice(2, Math.max(2, l.length - 2)).replace(/ +$/, "")))
        : lines
    let joined = ""
    for (let i = 0; i < out.length; i++) joined += out[i] + (parts[i * 2 + 1] ?? "")
    return joined
}

/** True for a chord the app owns (see the shortcut block in App.tsx); Ctrl/Meta is already held. */
function isAppChord(e: KeyLike): boolean {
    if (e.code === "Tab") return true // Ctrl+Tab / Ctrl+Shift+Tab - cycle sessions
    if (e.shiftKey) {
        // Ctrl+Shift+ P palette · F search/find · R review · J jump · K prev project
        return ["KeyP", "KeyF", "KeyR", "KeyJ", "KeyK"].includes(e.code)
    }
    if (e.code === "KeyK") return true // Ctrl+K - project switcher
    return /^Digit[1-9]$/.test(e.code) // Ctrl+1..9 - switch view
}

/**
 * What a key event in a terminal pane means. `ctrlCCopies` is read by the
 * caller at the moment of the key press, so a settings change applies to
 * panes that are already open.
 */
export function classifyKey(
    e: KeyLike,
    ctx: { hasSelection: boolean; ctrlCCopies: boolean }
): KeyAction {
    if (e.type !== "keydown") return "pass"
    const mod = e.ctrlKey || e.metaKey
    // Alt+digit (jump to session) and Alt+arrow (move between panes) are the
    // app's. Every other Alt chord reaches the pty - Alt+V in particular is
    // Claude Code's image paste. AltGr arrives as Ctrl+Alt, so anything
    // carrying Ctrl is not treated as an Alt chord here.
    if (e.altKey && !mod) {
        if (/^Digit[1-9]$/.test(e.code)) return "app"
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.code)) return "app"
        return "pass"
    }
    if (e.code === "Insert" && e.shiftKey && !mod && !e.altKey) return "paste"
    if (!mod || e.altKey) return "pass"
    const k = e.key.toLowerCase()
    if (k === "v") return "paste"
    if (k === "c") {
        if (e.shiftKey) return ctx.hasSelection ? "copy" : "swallow"
        // Windows Terminal: copy when something is selected, else interrupt.
        return ctx.ctrlCCopies && ctx.hasSelection ? "copy" : "pass"
    }
    return isAppChord(e) ? "app" : "pass"
}

/**
 * A paste that would run line by line: it has a newline, the shell has not
 * turned on bracketed paste (PowerShell's PSReadLine does not), and the user
 * has not opted out.
 */
export function needsMultilineConfirm(text: string, bracketedMode: boolean, enabled: boolean): boolean {
    return enabled && !bracketedMode && /[\r\n]/.test(text)
}

/** Lines that will run: a trailing newline ends the last line, it does not add one. */
export function pasteLineCount(text: string): number {
    const lines = text.split(/\r\n|\r|\n/)
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop()
    return lines.length
}

export type PastePlan =
    | { kind: "write"; text: string; fromText: boolean }
    | { kind: "toast"; message: string }
    | { kind: "nothing" }

const ERROR_COPY: Record<Extract<ClipboardPaste, { kind: "error" }>["reason"], string> = {
    "too-large": "Clipboard text is over 5 MB - nothing was pasted",
    unreadable: "Couldn't read the clipboard - nothing was pasted",
    "image-failed": "Couldn't save the clipboard image - nothing was pasted"
}

/**
 * What main's clipboard read turns into. A write's text is already safe to
 * hand to `term.paste` (which adds the brackets when the shell asked for
 * them). An error is only ever a toast - nothing reaches the pty.
 */
export function planPaste(r: ClipboardPaste): PastePlan {
    switch (r.kind) {
        case "text": {
            const text = sanitizePaste(r.text)
            return text ? { kind: "write", text, fromText: true } : { kind: "nothing" }
        }
        case "files":
            return r.paths.length
                ? { kind: "write", text: formatPastedPaths(r.paths), fromText: false }
                : { kind: "nothing" }
        case "image":
            return r.path ? { kind: "write", text: r.path, fromText: false } : { kind: "nothing" }
        case "error":
            return { kind: "toast", message: ERROR_COPY[r.reason] ?? ERROR_COPY.unreadable }
        default:
            return { kind: "nothing" }
    }
}
