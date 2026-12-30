import { describe, expect, it } from "vitest"
import { zoomChordStep, zoomCommands } from "../src/renderer/src/zoomKeys"

const ev = (code: string, key: string, over: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean }> = {}) => ({
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
    code,
    key,
    ...over
})

describe("zoomChordStep", () => {
    it("matches the US chords and the numpad", () => {
        expect(zoomChordStep(ev("Equal", "="))).toBe(1)
        expect(zoomChordStep(ev("Minus", "-"))).toBe(-1)
        expect(zoomChordStep(ev("Digit0", "0"))).toBe(0)
        expect(zoomChordStep(ev("NumpadAdd", "+"))).toBe(1)
        expect(zoomChordStep(ev("NumpadSubtract", "-"))).toBe(-1)
    })
    it("zooms in on '+' with Shift (US Ctrl+Shift+=)", () => {
        expect(zoomChordStep(ev("Equal", "+", { shiftKey: true }))).toBe(1)
    })
    it("zooms in where '+' has its own key (de-DE) and where '=' is Shift+0", () => {
        expect(zoomChordStep(ev("BracketRight", "+"))).toBe(1)
        expect(zoomChordStep(ev("Digit0", "=", { shiftKey: true }))).toBe(1)
    })
    it("leaves the other Shift chords on these keys alone", () => {
        // Ctrl+Shift+- splits a terminal pane down.
        expect(zoomChordStep(ev("Minus", "_", { shiftKey: true }))).toBeNull()
        expect(zoomChordStep(ev("Digit0", ")", { shiftKey: true }))).toBeNull()
    })
    it("needs Ctrl and refuses Alt (AltGr arrives as Ctrl+Alt)", () => {
        expect(zoomChordStep(ev("Equal", "=", { ctrlKey: false }))).toBeNull()
        expect(zoomChordStep(ev("Digit0", "}", { altKey: true }))).toBeNull()
        expect(zoomChordStep(ev("Equal", "=", { altKey: true }))).toBeNull()
    })
    it("ignores unrelated keys", () => {
        expect(zoomChordStep(ev("KeyK", "k"))).toBeNull()
    })
})

describe("zoomCommands", () => {
    it("names the applied zoom on the reset row only when it is known", () => {
        expect(zoomCommands(1.25, false)[2].title).toBe("Zoom interface back to 100% (now 125%)")
        expect(zoomCommands(undefined, false)[2].title).toBe("Zoom interface back to 100%")
        expect(zoomCommands(null, false)[2].title).toBe("Zoom interface back to 100%")
    })
    it("advertises the chords only outside the Terminal view, where they size the text instead", () => {
        expect(zoomCommands(1, false).map((c) => c.kbd)).toEqual(["Ctrl+=", "Ctrl+-", "Ctrl+0"])
        expect(zoomCommands(1, true).map((c) => c.kbd)).toEqual([undefined, undefined, undefined])
    })
    it("steps in, out and back", () => {
        expect(zoomCommands(1, false).map((c) => c.step)).toEqual([1, -1, 0])
    })
})
