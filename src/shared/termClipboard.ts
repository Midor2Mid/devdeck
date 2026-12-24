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
    /** Auto-repeat of a held key. */
    repeat?: boolean
}

/**
 * - `copy`    copy the selection; never reaches the pty (no `\x03`).
 * - `paste`   run the app's single paste path; the native paste is cancelled.
 * - `app`     an app chord: xterm must not encode it, the DOM event still bubbles.
 * - `pass`    xterm handles it as usual.
 * - `swallow` nothing happens (Ctrl+Shift+C with nothing selected).
 */
export type KeyAction = "copy" | "paste" | "app" | "pass" | "swallow"

// Whole escape sequences first, so their parameters do not survive as text:
// OSC / DCS / SOS / PM / APC up to their terminator (BEL or ST), then CSI -
// whose final-byte range includes `_`, i.e. ConPTY's win32-input-mode key
// encoding - then any other ESC plus intermediates and one final byte.
const STRING_SEQ = /\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)/g
const CSI_SEQ = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]?/g
const ESC_SEQ = /\x1b[\x20-\x2f]*[\x30-\x7e]?/g
// What is left: every C0 but TAB/LF/CR, DEL, and C1 (incl. 8-bit CSI \x9b).
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g

/**
 * Pasted text reduced to text: every escape sequence removed whole, then every
 * remaining control character except TAB, CR and LF (Windows Terminal's
 * `filterOnPaste` rule). Two attacks this closes: a pasted `ESC[201~` closing
 * the bracket xterm wraps around the paste, and ConPTY's win32-input key
 * encoding (`ESC[13;28;13;1;0;1_` is "Enter down"), which ConPTY always decodes
 * and which carries no CR or LF - so a single-line paste could press Enter by
 * itself, past both the bracket and the multi-line confirm (review B1).
 * With ESC gone nothing left can be decoded as a key, so no loop is needed.
 */
export function sanitizePaste(text: string): string {
    return text.replace(STRING_SEQ, "").replace(CSI_SEQ, "").replace(ESC_SEQ, "").replace(CONTROLS, "")
}

/**
 * How the pane will parse a pasted path. `agent` is an agent CLI reading the
 * text as text; `unknown` is a custom shell we cannot identify.
 */
export type PasteShell = "powershell" | "cmd" | "posix" | "agent" | "unknown"

/** The pane's facts, reduced to how it parses pasted text. */
export function pasteShellOf(pane: {
    isAgent: boolean
    shellKind: string | undefined
    customShellPath: string
}): PasteShell {
    if (pane.isAgent) return "agent"
    switch (pane.shellKind) {
        case "powershell":
            return "powershell"
        case "cmd":
            return "cmd"
        case "gitbash":
        case "wsl":
            return "posix"
        case "custom": {
            const exe = (pane.customShellPath.split(/[\\/]/).pop() ?? "").toLowerCase()
            if (/^(pwsh|powershell)(\.exe)?$/.test(exe)) return "powershell"
            if (/^cmd(\.exe)?$/.test(exe)) return "cmd"
            if (/^(bash|sh|zsh|dash|wsl)(\.exe)?$/.test(exe)) return "posix"
            return "unknown"
        }
        default:
            return "unknown"
    }
}

/** Characters that mean nothing to any shell we paste into: such a path goes in bare. */
const SAFE_PATH = /^[A-Za-z0-9_\-.:\\/]+$/
// PowerShell ends a single-quoted string on any of these, and escapes each by doubling.
const PS_QUOTES = /['\u2018\u2019\u201a\u201b]/g

function quotePath(p: string, shell: PasteShell): string {
    if (SAFE_PATH.test(p)) return p
    if (shell === "powershell") return `'${p.replace(PS_QUOTES, (q) => q + q)}'`
    if (shell === "posix") return `'${p.replace(/'/g, "'\\''")}'`
    return `"${p}"`
}

function riskyPath(p: string, shell: PasteShell): boolean {
    // No quoting makes `"` safe in cmd or an unknown shell, so ask everywhere.
    if (p.includes('"')) return true
    // cmd expands %VAR% even inside double quotes.
    if (shell === "cmd") return p.includes("%")
    if (shell === "unknown") return !SAFE_PATH.test(p)
    return false
}

/**
 * Paths as shell arguments for this pane, one space apart. Anything outside a
 * safe character set is quoted in the form that makes it inert in that shell
 * (PowerShell `'...'` expands nothing; its `"..."` expands `$(...)`). `risky`
 * says no quoting makes a path safe here, so the caller asks first.
 */
export function formatPastedPaths(paths: string[], shell: PasteShell): { text: string; risky: boolean } {
    return {
        text: paths.map((p) => quotePath(p, shell)).join(" "),
        risky: paths.some((p) => riskyPath(p, shell))
    }
}

/** A selection worth copying: a drag over blank cells is no selection (review A S3). */
export function hasCopyableText(sel: string): boolean {
    return /\S/.test(sel)
}

/** The toast for a paste main cut short, from `pty:pasteCancelled`'s count. */
export function pasteStoppedMessage(droppedBytes: number | undefined): string {
    if (typeof droppedBytes !== "number" || !Number.isFinite(droppedBytes) || droppedBytes <= 0)
        return "Paste stopped - the rest was not sent"
    if (droppedBytes < 1024)
        return `Paste stopped - ${droppedBytes} byte${droppedBytes === 1 ? "" : "s"} not sent`
    return `Paste stopped - ${Math.round(droppedBytes / 1024)} KB not sent`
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

/**
 * The letter a chord means. The typed key when it is a Latin letter (so
 * Dvorak's physical V, which types "k", is Ctrl+K); the physical key otherwise,
 * so Ctrl+C and Ctrl+V still work on a Cyrillic or Greek layout.
 */
function letterOf(e: KeyLike): string {
    const k = e.key.toLowerCase()
    if (/^[a-z]$/.test(k)) return k
    const m = /^Key([A-Z])$/.exec(e.code)
    return m ? m[1].toLowerCase() : k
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
    // A held paste chord pastes once: each repeat would be another clipboard
    // read (and, for an image, another PNG encode and temp file).
    if (e.code === "Insert" && e.shiftKey && !mod && !e.altKey) return e.repeat ? "swallow" : "paste"
    if (!mod || e.altKey) return "pass"
    const k = letterOf(e)
    if (k === "v") return e.repeat ? "swallow" : "paste"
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

const PREVIEW_MAX = 80

/**
 * The confirm bar's question for a write, or null to paste at once. A risky
 * path is always asked about; multi-line text only outside bracketed paste and
 * with the setting on. The preview is the first line, so the question can be
 * answered without guessing what is on the clipboard (review B N8).
 */
export function pasteQuestion(
    plan: { text: string; fromText: boolean; riskyPath: boolean },
    bracketedMode: boolean,
    confirmMultiline: boolean
): { question: string; preview: string } | null {
    const first = plan.text.split(/\r\n|\r|\n/)[0]
    const preview = first.length > PREVIEW_MAX ? first.slice(0, PREVIEW_MAX) + "\u2026" : first
    if (plan.riskyPath)
        return { question: "Paste this path? Part of the name may run as code in this shell.", preview }
    if (!plan.fromText || !needsMultilineConfirm(plan.text, bracketedMode, confirmMultiline)) return null
    const n = pasteLineCount(plan.text)
    return {
        question: n === 1 ? "Paste 1 line? It will run as typed." : `Paste ${n} lines? Each line will run as typed.`,
        preview
    }
}

export type PastePlan =
    /** `riskyPath`: a pasted path no quoting makes safe in this shell - ask first. */
    | { kind: "write"; text: string; fromText: boolean; riskyPath: boolean }
    | { kind: "toast"; message: string }
    | { kind: "nothing" }

const ERROR_COPY: Record<Extract<ClipboardPaste, { kind: "error" }>["reason"], string> = {
    "too-large": "Clipboard text is over 5 MB - nothing was pasted",
    unreadable: "Couldn't read the clipboard - nothing was pasted",
    "image-failed": "Couldn't save the clipboard image - nothing was pasted"
}

function writePaths(paths: string[], shell: PasteShell): PastePlan {
    if (!paths.length) return { kind: "nothing" }
    const { text, risky } = formatPastedPaths(paths, shell)
    return { kind: "write", text, fromText: false, riskyPath: risky }
}

/**
 * What main's clipboard read turns into for a pane whose shell is `shell`. A
 * write's text is already safe to hand to `term.paste` (which adds the
 * brackets when the shell asked for them). An error is only ever a toast -
 * nothing reaches the pty.
 */
export function planPaste(r: ClipboardPaste, shell: PasteShell): PastePlan {
    switch (r.kind) {
        case "text": {
            const text = sanitizePaste(r.text)
            return text ? { kind: "write", text, fromText: true, riskyPath: false } : { kind: "nothing" }
        }
        case "files":
            return writePaths(r.paths, shell)
        case "image":
            return writePaths(r.path ? [r.path] : [], shell)
        case "error":
            return { kind: "toast", message: ERROR_COPY[r.reason] ?? ERROR_COPY.unreadable }
        default:
            return { kind: "nothing" }
    }
}
