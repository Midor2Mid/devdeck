import { describe, it, expect } from "vitest"
import { pasteMoreLines } from "../src/renderer/src/pasteView"

describe("pasteMoreLines", () => {
    it("counts the lines after the previewed one", () => {
        expect(pasteMoreLines("echo one\necho two\necho three")).toBe(2)
        expect(pasteMoreLines("a\r\nb")).toBe(1)
    })
    it("a trailing newline adds no line", () => {
        expect(pasteMoreLines("a\nb\n")).toBe(1)
        expect(pasteMoreLines("only\n")).toBe(0)
    })
    it("starts after the first non-blank line, which is what the preview shows", () => {
        expect(pasteMoreLines("\n\nfirst\nsecond")).toBe(1)
        expect(pasteMoreLines("   \n")).toBe(0)
    })
})
