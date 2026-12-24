import { describe, it, expect } from "vitest"
import {
    sanitizePaste,
    formatPastedPaths,
    cleanCopy,
    classifyKey,
    needsMultilineConfirm,
    pasteLineCount,
    planPaste,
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
const noSel = { hasSelection: false, ctrlCCopies: true }
const sel = { hasSelection: true, ctrlCCopies: true }

describe("sanitizePaste", () => {
    it("removes every bracketed-paste start and end marker", () => {
        expect(sanitizePaste(`a${ESC}[201~rm -rf x\r`)).toBe("arm -rf x\r")
        expect(sanitizePaste(`${ESC}[200~x${ESC}[201~${ESC}[201~y${ESC}[200~`)).toBe("xy")
    })
    it("leaves ordinary text, other escapes and lookalikes byte-identical", () => {
        const s = `ls -la\r\n${ESC}[31mred${ESC}[0m [201~ 201~ \u00e9\u{1F600}`
        expect(sanitizePaste(s)).toBe(s)
        expect(sanitizePaste("")).toBe("")
    })
    it("does not rebuild a marker out of the pieces it removed", () => {
        // Removing the inner marker must not leave a new ESC[201~ behind.
        expect(sanitizePaste(`${ESC}[20${ESC}[201~1~`)).not.toContain(`${ESC}[201~`)
    })
})

describe("formatPastedPaths", () => {
    it("joins with one space and quotes only paths with whitespace", () => {
        expect(formatPastedPaths(["C:\\a\\b.txt", "D:\\My Files\\c.png"])).toBe(
            'C:\\a\\b.txt "D:\\My Files\\c.png"'
        )
        expect(formatPastedPaths(["C:\\tab\there"])).toBe('"C:\\tab\there"')
    })
    it("a single path is returned bare, with no trailing newline", () => {
        expect(formatPastedPaths(["C:\\x.png"])).toBe("C:\\x.png")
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
            key({ code: "KeyK", key: "k", ctrlKey: true }),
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
        expect(planPaste({ kind: "text", text: `a${ESC}[201~b` })).toEqual({
            kind: "write",
            text: "ab",
            fromText: true
        })
    })
    it("files and image become paths", () => {
        expect(planPaste({ kind: "files", paths: ["C:\\a b\\x", "C:\\y"] })).toEqual({
            kind: "write",
            text: '"C:\\a b\\x" C:\\y',
            fromText: false
        })
        expect(planPaste({ kind: "image", path: "C:\\T\\devdeck-paste\\1.png" })).toEqual({
            kind: "write",
            text: "C:\\T\\devdeck-paste\\1.png",
            fromText: false
        })
    })
    it("empty, or text that sanitizes to nothing, writes nothing and says nothing", () => {
        expect(planPaste({ kind: "empty" })).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "text", text: "" })).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "text", text: `${ESC}[201~` })).toEqual({ kind: "nothing" })
        expect(planPaste({ kind: "files", paths: [] })).toEqual({ kind: "nothing" })
    })
    it("every error is a toast and never a write", () => {
        expect(planPaste({ kind: "error", reason: "too-large" })).toEqual({
            kind: "toast",
            message: "Clipboard text is over 5 MB - nothing was pasted"
        })
        expect(planPaste({ kind: "error", reason: "unreadable" })).toEqual({
            kind: "toast",
            message: "Couldn't read the clipboard - nothing was pasted"
        })
        expect(planPaste({ kind: "error", reason: "image-failed" })).toEqual({
            kind: "toast",
            message: "Couldn't save the clipboard image - nothing was pasted"
        })
    })
})
