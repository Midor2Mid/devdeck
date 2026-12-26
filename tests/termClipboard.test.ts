import { describe, it, expect } from "vitest"
import { CHUNK_MAX, PACE_MS } from "../src/main/ptyWriteQueue"
import {
    sanitizePaste,
    formatPastedPaths,
    cleanCopy,
    classifyKey,
    shellOwnsChord,
    needsMultilineConfirm,
    pasteLineCount,
    planPaste,
    hasCopyableText,
    pasteShellOf,
    pasteStoppedMessage,
    pasteQuestion,
    PASTE_UNITS_PER_SEC,
    LONG_PASTE_BYTES,
    isNonTypingInput,
    consumedInputKind,
    SpawnedShells,
    type KeyLike
} from "../src/shared/termClipboard"

const ESC = "\x1b"

function key(over: Partial<KeyLike>): KeyLike {
    return {
        type: "keydown",
        code: "",
        key: "",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        ...over
    }
}
const w = (text: string, fromText = true, riskyPath = false) => ({ text, fromText, riskyPath })
const noSel = { hasSelection: false, ctrlCCopies: true }
const sel = { hasSelection: true, ctrlCCopies: true }

describe("sanitizePaste", () => {
    it("removes every bracketed-paste start and end marker", () => {
        expect(sanitizePaste(`a${ESC}[201~rm -rf x\r`)).toBe("arm -rf x\r")
        expect(sanitizePaste(`${ESC}[200~x${ESC}[201~${ESC}[201~y${ESC}[200~`)).toBe("xy")
    })
    it("review B1: a ConPTY win32-input Enter cannot press Enter on its own", () => {
        // `calc` + "Enter key down" in win32-input-mode: no CR, no LF, ran in cmd and PowerShell.
        const out = sanitizePaste(`calc${ESC}[13;28;13;1;0;1_`)
        expect(out).toBe("calc")
        expect(out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/)
        // Ctrl+Break the same way.
        expect(sanitizePaste(`x${ESC}[67;46;3;1;8;1_y`)).toBe("xy")
    })
    it("removes CSI, OSC, DCS/APC and two-byte escapes whole", () => {
        expect(sanitizePaste(`${ESC}[31mred${ESC}[0m`)).toBe("red")
        expect(sanitizePaste(`a${ESC}]0;title${"\x07"}b`)).toBe("ab")
        expect(sanitizePaste(`a${ESC}]8;;http://x${ESC}\\link${ESC}]8;;${ESC}\\b`)).toBe("alinkb")
        expect(sanitizePaste(`a${ESC}Pq#0;1${ESC}\\b`)).toBe("ab")
        expect(sanitizePaste(`a${ESC}_payload${ESC}\\b`)).toBe("ab")
        expect(sanitizePaste(`a${ESC}Ob${ESC}7c`)).toBe("abc")
        expect(sanitizePaste(`a${ESC}`)).toBe("a")
    })
    it("strips C0 except TAB/CR/LF, DEL, and C1 (incl. the 8-bit CSI)", () => {
        expect(sanitizePaste("a\x00b\x03c\x04d\x08e\x7ff\x9b31mg\x85h")).toBe("abcdef31mgh")
        expect(sanitizePaste("keep\ttab\r\nand\rcr\n")).toBe("keep\ttab\r\nand\rcr\n")
    })
    it("leaves ordinary text and lookalikes byte-identical", () => {
        const s = `ls -la\r\n[201~ 201~ \u00e9\u{1F600} | \u2502 $env:X`
        expect(sanitizePaste(s)).toBe(s)
        expect(sanitizePaste("")).toBe("")
    })
    it("does not rebuild a marker out of the pieces it removed", () => {
        expect(sanitizePaste(`${ESC}[20${ESC}[201~1~`)).not.toContain(ESC)
    })
})

describe("formatPastedPaths", () => {
    it("leaves safe paths bare, one space apart, no trailing newline", () => {
        for (const sh of ["powershell", "cmd", "posix", "unknown"] as const)
            expect(formatPastedPaths(["C:\\a\\b.txt", "D:\\x-y_z\\c.png"], sh)).toEqual({
                text: "C:\\a\\b.txt D:\\x-y_z\\c.png",
                risky: false
            })
    })
    it("PowerShell: single quotes, nothing expands, quote chars doubled", () => {
        expect(formatPastedPaths(["D:\\My Files\\c.png"], "powershell").text).toBe("'D:\\My Files\\c.png'")
        expect(formatPastedPaths(["C:\\dl\\a;calc.exe;.txt"], "powershell").text).toBe("'C:\\dl\\a;calc.exe;.txt'")
        expect(formatPastedPaths(["C:\\dl\\notes $(calc).txt"], "powershell").text).toBe("'C:\\dl\\notes $(calc).txt'")
        expect(formatPastedPaths(["C:\\dl\\it's.txt"], "powershell").text).toBe("'C:\\dl\\it''s.txt'")
        // PowerShell also closes a single-quoted string on the typographic quotes.
        expect(formatPastedPaths(["C:\\dl\\it\u2019s.txt"], "powershell").text).toBe("'C:\\dl\\it\u2019\u2019s.txt'")
        expect(formatPastedPaths(["C:\\dl\\a;calc.exe;.txt"], "powershell").risky).toBe(false)
    })
    it("cmd: double quotes; % and \" need a confirm", () => {
        expect(formatPastedPaths(["C:\\dl\\a&calc.exe&.txt"], "cmd")).toEqual({
            text: '"C:\\dl\\a&calc.exe&.txt"',
            risky: false
        })
        expect(formatPastedPaths(["C:\\dl\\100%PATH%.txt"], "cmd").risky).toBe(true)
        expect(formatPastedPaths(["C:\\dl\\100%.txt"], "powershell").risky).toBe(false)
    })
    it('a " anywhere needs a confirm, in every shell', () => {
        for (const sh of ["powershell", "cmd", "posix", "unknown"] as const)
            expect(formatPastedPaths(['C:\\a"b'], sh).risky).toBe(true)
    })
    it("posix shells: single quotes with ' as '\\''", () => {
        expect(formatPastedPaths(["C:\\it's here"], "posix").text).toBe("'C:\\it'\\''s here'")
    })
    it("unknown shell: $, backtick, %, &, ; all ask first", () => {
        for (const c of ["$", "`", "%", "&", ";"])
            expect(formatPastedPaths([`C:\\dl\\a${c}b.txt`], "unknown").risky, c).toBe(true)
    })
    it("unknown shell: double quotes, and a confirm whenever a path leaves the safe set", () => {
        expect(formatPastedPaths(["C:\\a b"], "unknown")).toEqual({ text: '"C:\\a b"', risky: true })
        expect(formatPastedPaths(["C:\\ab"], "unknown").risky).toBe(false)
    })
})

describe("pasteShellOf", () => {
    it("maps the pane's shell to how it parses a pasted path", () => {
        expect(pasteShellOf({ shellKind: "powershell", customShellPath: "" })).toBe("powershell")
        expect(pasteShellOf({ shellKind: "cmd", customShellPath: "" })).toBe("cmd")
        expect(pasteShellOf({ shellKind: "gitbash", customShellPath: "" })).toBe("posix")
        expect(pasteShellOf({ shellKind: "wsl", customShellPath: "" })).toBe("posix")
        expect(pasteShellOf({ shellKind: "custom", customShellPath: "C:\\Program Files\\PowerShell\\7\\pwsh.exe" })).toBe("powershell")
        expect(pasteShellOf({ shellKind: "custom", customShellPath: "C:\\tools\\nu.exe" })).toBe("unknown")
        expect(pasteShellOf({ shellKind: undefined, customShellPath: "" })).toBe("unknown")
    })
    it("review B-2 S2a: an agent pane is its shell underneath, so a path is quoted for that shell", () => {
        // The agent's pane runs PowerShell; when the agent exits the prompt is PowerShell's,
        // where "..." would run $(...). Single quotes are still plain text to the agent.
        const shell = pasteShellOf({ shellKind: "powershell", customShellPath: "" })
        expect(formatPastedPaths(["C:\\dl\\a $('IN'+'J').txt"], shell)).toEqual({
            text: "'C:\\dl\\a $(''IN''+''J'').txt'",
            risky: false
        })
    })
})

describe("isNonTypingInput", () => {
    it("terminal replies and mouse reports are not typing", () => {
        for (const d of ["\x1b[?1;2c", "\x1b[12;40R", "\x1b[I", "\x1b[O", "\x1b[<0;10;5M", "\x1b[<0;10;5m", "\x1b[M #!", "\x1b]11;rgb:0000/0000/0000\x1b\\", "\x1b]10;rgb:ffff/ffff/ffff\x07", "\x1b[0n", "\x1b[?997;1n"])
            expect(isNonTypingInput(d), JSON.stringify(d)).toBe(true)
    })
    it("keys and text are typing", () => {
        for (const d of ["x", "\r", "\x1b", "\x1b[A", "\x1b[13u", "git status", "\x03"])
            expect(isNonTypingInput(d), JSON.stringify(d)).toBe(false)
    })
})

describe("hasCopyableText (review A S3)", () => {
    it("a selection of blank cells is no selection", () => {
        expect(hasCopyableText("")).toBe(false)
        expect(hasCopyableText("   \n  ")).toBe(false)
        expect(hasCopyableText(" a ")).toBe(true)
    })
})

describe("pasteStoppedMessage", () => {
    it("says how much of the paste was sent, in the total's unit, never rounding up", () => {
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024)).toBe("Paste stopped - 4 of 30 KB sent")
        expect(pasteStoppedMessage(30 * 1024 - 100, 30 * 1024)).toBe("Paste stopped - 0 of 30 KB sent")
        expect(pasteStoppedMessage(300, 900)).toBe("Paste stopped - 600 of 900 bytes sent")
        expect(pasteStoppedMessage(1024 * 1024, 3 * 1024 * 1024)).toBe("Paste stopped - 2.0 of 3.0 MB sent")
        expect(pasteStoppedMessage(1, 1024 * 1024 * 1.25)).toBe("Paste stopped - 1.2 of 1.3 MB sent")
    })
    it("names what was not sent only when main says the input was consumed (review A-3)", () => {
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024, "key")).toBe(
            "Paste stopped - 4 of 30 KB sent. Your key was not sent."
        )
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024, "paste")).toBe(
            "Paste stopped - 4 of 30 KB sent. Your second paste was not sent."
        )
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024, "other")).toBe(
            "Paste stopped - 4 of 30 KB sent. Your input was not sent."
        )
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024, false)).toBe("Paste stopped - 4 of 30 KB sent")
        expect(pasteStoppedMessage(26 * 1024, 30 * 1024, undefined)).toBe("Paste stopped - 4 of 30 KB sent")
        expect(pasteStoppedMessage(undefined, undefined, "key")).toBe(
            "Paste stopped - the rest was not sent. Your key was not sent."
        )
    })
    it("without a usable total, says only what was not sent", () => {
        expect(pasteStoppedMessage(30 * 1024, undefined)).toBe("Paste stopped - 30 KB not sent")
        expect(pasteStoppedMessage(1, NaN)).toBe("Paste stopped - 1 byte not sent")
        expect(pasteStoppedMessage(10, 5)).toBe("Paste stopped - 10 bytes not sent")
    })
    it("a missing or nonsense count does not invent a number", () => {
        expect(pasteStoppedMessage(undefined, 100)).toBe("Paste stopped - the rest was not sent")
        expect(pasteStoppedMessage(NaN, 100)).toBe("Paste stopped - the rest was not sent")
        expect(pasteStoppedMessage(-3, 100)).toBe("Paste stopped - the rest was not sent")
    })
})

describe("long paste estimate", () => {
    it("the typing rate is main's queue pace", () => {
        expect(PASTE_UNITS_PER_SEC).toBe((CHUNK_MAX * 1000) / PACE_MS)
    })
    it("asks above 256 KB only, by UTF-8 size, with size and duration", () => {
        const at = "a".repeat(LONG_PASTE_BYTES)
        expect(pasteQuestion(w(at), true, false)).toBeNull()
        expect(pasteQuestion(w(at + "a"), true, false)?.question).toBe(
            "Paste 256 KB? About 20 seconds to type in. Typing stops it."
        )
        // 100k three-byte characters: 300 KB of UTF-8 though only 100k units.
        expect(pasteQuestion(w("\u20ac".repeat(100_000)), true, false)?.question).toBe(
            "Paste 293 KB? About 8 seconds to type in. Typing stops it."
        )
    })
    it("rounds minutes to the half", () => {
        expect(pasteQuestion(w("a".repeat(1.2 * 1024 * 1024)), true, false)?.question).toBe(
            "Paste 1.2 MB? About 1\u00bd minutes to type in. Typing stops it."
        )
        expect(pasteQuestion(w("a".repeat(5 * 1024 * 1024)), true, false)?.question).toBe(
            "Paste 5.0 MB? About 7 minutes to type in. Typing stops it."
        )
        expect(pasteQuestion(w("a".repeat(800 * 1024)), true, false)?.question).toBe(
            "Paste 800 KB? About 1 minute to type in. Typing stops it."
        )
    })
    it("a long multi-line paste into an unbracketed shell says both", () => {
        expect(pasteQuestion(w("a".repeat(300 * 1024) + "\nb"), false, true)?.question).toBe(
            "Paste 300 KB? About 24 seconds to type in. Typing stops it. Each of its 2 lines will run as typed."
        )
    })
})

describe("cleanCopy", () => {
    it("strips Claude Code's box gutter when every non-empty line has both sides", () => {
        const box = "\u2502 first line     \u2502\n\u2502   indented     \u2502\n\n\u2502 last \u2502"
        expect(cleanCopy(box)).toBe("first line\n  indented\n\nlast")
    })
    it("keeps the line-ending style", () => {
        expect(cleanCopy("\u2502 a \u2502\r\n\u2502 b \u2502")).toBe("a\r\nb")
        expect(cleanCopy("a  \r\nb  ")).toBe("a\r\nb")
    })
    it("never strips a single-line selection, only trims its trailing spaces", () => {
        expect(cleanCopy("\u2502 only \u2502   ")).toBe("\u2502 only \u2502")
        expect(cleanCopy("\u2502 only \u2502\n   \n")).toBe("\u2502 only \u2502\n\n")
    })
    it("returns a table with a pipe in some rows verbatim (trailing spaces aside)", () => {
        const t = "\u2502 a \u2502\nplain row   \n\u2502 c \u2502"
        expect(cleanCopy(t)).toBe("\u2502 a \u2502\nplain row\n\u2502 c \u2502")
    })
    it("never touches ASCII pipes or a box char inside a line", () => {
        const t = "| a | b |\n| c | d |"
        expect(cleanCopy(t)).toBe(t)
        expect(cleanCopy("\u2502 x \u2502 y \u2502\n\u2502 z \u2502")).toBe("x \u2502 y\nz")
    })
    it("leaves text with no trailing spaces untouched", () => {
        expect(cleanCopy("hello\nworld\n")).toBe("hello\nworld\n")
    })
})

describe("classifyKey", () => {
    it("all four paste chords classify as paste", () => {
        expect(classifyKey(key({ code: "KeyV", key: "v", ctrlKey: true }), noSel)).toBe("paste")
        expect(classifyKey(key({ code: "KeyV", key: "V", ctrlKey: true, shiftKey: true }), noSel)).toBe(
            "paste"
        )
        expect(classifyKey(key({ code: "Insert", key: "Insert", shiftKey: true }), noSel)).toBe("paste")
        // A selection does not change paste.
        expect(classifyKey(key({ code: "KeyV", key: "v", ctrlKey: true }), sel)).toBe("paste")
    })
    it("Ctrl+C copies with a selection when the setting is on, else passes (SIGINT)", () => {
        const c = key({ code: "KeyC", key: "c", ctrlKey: true })
        expect(classifyKey(c, sel)).toBe("copy")
        expect(classifyKey(c, noSel)).toBe("pass")
        expect(classifyKey(c, { hasSelection: true, ctrlCCopies: false })).toBe("pass")
    })
    it("Ctrl+Shift+C copies a selection in every setting, and is swallowed without one", () => {
        const c = key({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true })
        expect(classifyKey(c, sel)).toBe("copy")
        expect(classifyKey(c, { hasSelection: true, ctrlCCopies: false })).toBe("copy")
        expect(classifyKey(c, noSel)).toBe("swallow")
    })
    it("Alt+V reaches the pty (Claude Code's image paste)", () => {
        expect(classifyKey(key({ code: "KeyV", key: "v", altKey: true }), noSel)).toBe("pass")
    })
    it("app chords stay out of the pty", () => {
        const app = [
            key({ code: "Tab", key: "Tab", ctrlKey: true }),
            key({ code: "Tab", key: "Tab", ctrlKey: true, shiftKey: true }),
            key({ code: "Digit1", key: "1", ctrlKey: true }),
            key({ code: "Digit9", key: "9", ctrlKey: true }),
            key({ code: "ArrowLeft", key: "ArrowLeft", altKey: true }),
            key({ code: "ArrowDown", key: "ArrowDown", altKey: true }),
            key({ code: "Digit3", key: "3", altKey: true }),
            key({ code: "KeyP", key: "P", ctrlKey: true, shiftKey: true }),
            key({ code: "KeyF", key: "F", ctrlKey: true, shiftKey: true })
        ]
        for (const k of app) expect(classifyKey(k, noSel), JSON.stringify(k)).toBe("app")
    })
    // audit2 TERMINAL-7: kill-line and operate-and-get-next are the shell's.
    it("Ctrl+K and Ctrl+O reach the shell; Ctrl+Shift+K stays the app's", () => {
        expect(classifyKey(key({ code: "KeyK", key: "k", ctrlKey: true }), noSel)).toBe("pass")
        expect(classifyKey(key({ code: "KeyO", key: "o", ctrlKey: true }), noSel)).toBe("pass")
        expect(classifyKey(key({ code: "KeyK", key: "K", ctrlKey: true, shiftKey: true }), noSel)).toBe("app")
        expect(shellOwnsChord(key({ code: "KeyK", key: "k", ctrlKey: true }))).toBe(true)
        expect(shellOwnsChord(key({ code: "KeyO", key: "o", ctrlKey: true }))).toBe(true)
        expect(shellOwnsChord(key({ code: "KeyK", key: "K", ctrlKey: true, shiftKey: true }))).toBe(false)
        expect(shellOwnsChord(key({ code: "KeyK", key: "k" }))).toBe(false)
    })
    it("matches C/V by layout: Latin key first, physical key for non-Latin layouts", () => {
        // Cyrillic layout: key is a Cyrillic letter, code is still KeyC/KeyV.
        expect(classifyKey(key({ code: "KeyC", key: "\u0441", ctrlKey: true }), sel)).toBe("copy")
        expect(classifyKey(key({ code: "KeyV", key: "\u043c", ctrlKey: true }), noSel)).toBe("paste")
        // Dvorak: the physical V key types "k", so it is not paste. (App chords
        // stay physical-key based, matching App.tsx.)
        expect(classifyKey(key({ code: "KeyV", key: "k", ctrlKey: true }), noSel)).not.toBe("paste")
    })
    it("a held-down paste chord pastes once: repeats are paste-repeat (cancelled natively, not pasted)", () => {
        expect(classifyKey(key({ code: "KeyV", key: "v", ctrlKey: true, repeat: true }), noSel)).toBe("paste-repeat")
        expect(classifyKey(key({ code: "Insert", key: "Insert", shiftKey: true, repeat: true }), noSel)).toBe(
            "paste-repeat"
        )
    })
    it("ordinary keys, AltGr and non-keydown events pass", () => {
        expect(classifyKey(key({ code: "KeyA", key: "a" }), noSel)).toBe("pass")
        expect(classifyKey(key({ code: "KeyL", key: "l", ctrlKey: true }), noSel)).toBe("pass")
        // AltGr arrives as Ctrl+Alt on Windows.
        expect(classifyKey(key({ code: "KeyV", key: "@", ctrlKey: true, altKey: true }), noSel)).toBe("pass")
        expect(classifyKey(key({ type: "keyup", code: "KeyV", key: "v", ctrlKey: true }), noSel)).toBe("pass")
        expect(classifyKey(key({ code: "Insert", key: "Insert" }), noSel)).toBe("pass")
    })
})

describe("needsMultilineConfirm / pasteLineCount", () => {
    it("asks only for multi-line text, outside bracketed mode, with the setting on", () => {
        expect(needsMultilineConfirm("a\nb", false, true)).toBe(true)
        expect(needsMultilineConfirm("a\rb", false, true)).toBe(true)
        expect(needsMultilineConfirm("a\nb", true, true)).toBe(false)
        expect(needsMultilineConfirm("a\nb", false, false)).toBe(false)
        expect(needsMultilineConfirm("one line", false, true)).toBe(false)
    })
    it("counts the lines that will run", () => {
        expect(pasteLineCount("a\nb\nc")).toBe(3)
        expect(pasteLineCount("a\r\nb\r\n")).toBe(2)
        expect(pasteLineCount("a\n")).toBe(1)
    })
})

describe("planPaste", () => {
    it("text is sanitized and flagged as text", () => {
        expect(planPaste({ kind: "text", text: `a${ESC}[201~b` }, "powershell")).toEqual({
            kind: "write",
            text: "ab",
            fromText: true,
            riskyPath: false
        })
    })
    it("files and image become quoted paths for the pane's shell", () => {
        expect(planPaste({ kind: "files", paths: ["C:\\a b\\x", "C:\\y"] }, "powershell")).toEqual({
            kind: "write",
            text: "'C:\\a b\\x' C:\\y",
            fromText: false,
            riskyPath: false
        })
        // Review B N1: the image path goes through the same quoting.
        expect(planPaste({ kind: "image", path: "C:\\Users\\John Doe\\T\\1.png" }, "cmd")).toEqual({
            kind: "write",
            text: '"C:\\Users\\John Doe\\T\\1.png"',
            fromText: false,
            riskyPath: false
        })
        expect(planPaste({ kind: "files", paths: ["C:\\a%b%"] }, "cmd")).toMatchObject({ riskyPath: true })
    })
    it("empty, or text that sanitizes to nothing, writes nothing and says nothing", () => {
        expect(planPaste({ kind: "empty" }, "cmd")).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "text", text: "" }, "cmd")).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "text", text: `${ESC}[201~\x03` }, "cmd")).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "files", paths: [] }, "cmd")).toEqual({ kind: "nothing" })
    })
    it("every error is a toast and never a write", () => {
        expect(planPaste({ kind: "error", reason: "too-large" }, "cmd")).toEqual({
            kind: "toast",
            message: "Clipboard text is over 5 MB - nothing was pasted"
        })
        expect(planPaste({ kind: "error", reason: "unreadable" }, "cmd")).toEqual({
            kind: "toast",
            message: "Couldn't read the clipboard - nothing was pasted"
        })
        expect(planPaste({ kind: "error", reason: "image-failed" }, "cmd")).toEqual({
            kind: "toast",
            message: "Couldn't save the clipboard image - nothing was pasted"
        })
    })
})

describe("pasteQuestion", () => {
    it("asks about multi-line text with a first-line preview", () => {
        expect(pasteQuestion(w("git status\nrm -rf x"), false, true)).toEqual({
            question: "Paste 2 lines? Each line will run as typed.",
            preview: "git status"
        })
        expect(pasteQuestion(w("one\n"), false, true)?.question).toBe("Paste 1 line? It will run as typed.")
    })
    it("previews the first non-blank line, so a blank first line cannot hide the payload", () => {
        expect(pasteQuestion(w("\n   \nrm -rf x\necho"), false, true)?.preview).toBe("rm -rf x")
    })
    it("truncates a long first line", () => {
        const q = pasteQuestion(w("x".repeat(200) + "\ny"), false, true)
        expect(q?.preview.length).toBeLessThanOrEqual(81)
        expect(q?.preview.endsWith("\u2026")).toBe(true)
    })
    it("no question for bracketed, single-line or opted-out text", () => {
        expect(pasteQuestion(w("a\nb"), true, true)).toBeNull()
        expect(pasteQuestion(w("a"), false, true)).toBeNull()
        expect(pasteQuestion(w("a\nb"), false, false)).toBeNull()
    })
    it("always asks about a risky path, even in bracketed mode", () => {
        expect(pasteQuestion(w('"C:\\a%b%"', false, true), true, false)).toEqual({
            question: "Paste this path? Part of the name may run as code in this shell.",
            preview: '"C:\\a%b%"'
        })
    })
})

describe("consumedInputKind", () => {
    const now = 10_000
    it("not consumed: nothing to name", () => {
        expect(consumedInputKind(false, { at: now - 50, kind: "key" }, now)).toBe(false)
    })
    it("the pane's own input just before the event is what was consumed", () => {
        expect(consumedInputKind(true, { at: now - 50, kind: "key" }, now)).toBe("key")
        expect(consumedInputKind(true, { at: now - 50, kind: "paste" }, now)).toBe("paste")
    })
    it("no recent input from this pane: it came from elsewhere (an app send, the phone)", () => {
        expect(consumedInputKind(true, { at: now - 5_000, kind: "key" }, now)).toBe("other")
        expect(consumedInputKind(true, null, now)).toBe("other")
    })
    it("main's own attribution wins when it sends one", () => {
        expect(consumedInputKind(true, { at: now - 50, kind: "key" }, now, "paste")).toBe("paste")
        expect(consumedInputKind(true, null, now, "key")).toBe("key")
        expect(consumedInputKind(true, null, now, "bogus")).toBe("other")
    })
})

describe("SpawnedShells (review B-3 N1)", () => {
    it("records the shell a process started with and keeps it across remounts", () => {
        const s = new SpawnedShells()
        s.noteSpawn("t1", { shellKind: "powershell", customShellPath: "" })
        // The default changed to cmd; a remount re-attaches the SAME process.
        s.noteSpawn("t1", { shellKind: "cmd", customShellPath: "" })
        expect(s.shellOf("t1")).toEqual({ shellKind: "powershell", customShellPath: "" })
    })
    it("forgets on exit, so a restart records the new process's shell", () => {
        const s = new SpawnedShells()
        s.noteSpawn("t1", { shellKind: "powershell", customShellPath: "" })
        s.forget("t1")
        s.noteSpawn("t1", { shellKind: "cmd", customShellPath: "" })
        expect(s.shellOf("t1")?.shellKind).toBe("cmd")
    })
    it("unknown pane: undefined, so the caller does not guess", () => {
        expect(new SpawnedShells().shellOf("nope")).toBeUndefined()
    })
})
