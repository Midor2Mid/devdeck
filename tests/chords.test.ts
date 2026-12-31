import { describe, it, expect } from "vitest"
import { chordFor, toAccelerator } from "../src/shared/chords"
import { zoomCommands } from "../src/renderer/src/zoomKeys"

describe("chordFor", () => {
    it("names Ctrl+K for the palette outside the Terminal view", () => {
        expect(chordFor("palette", { terminalView: false })).toBe("Ctrl+K")
    })

    it("names Ctrl+Shift+P in the Terminal view, where the shell owns Ctrl+K", () => {
        expect(chordFor("palette", { terminalView: true })).toBe("Ctrl+Shift+P")
    })

    it("names the interface zoom chords outside the Terminal view", () => {
        const ctx = { terminalView: false }
        expect([chordFor("zoomIn", ctx), chordFor("zoomOut", ctx), chordFor("zoomReset", ctx)]).toEqual([
            "Ctrl+=",
            "Ctrl+-",
            "Ctrl+0"
        ])
    })

    it("names no zoom chord in the Terminal view, where those keys size the terminal's text", () => {
        const ctx = { terminalView: true }
        expect(chordFor("zoomIn", ctx)).toBeNull()
        expect(chordFor("zoomOut", ctx)).toBeNull()
        expect(chordFor("zoomReset", ctx)).toBeNull()
    })
})

describe("toAccelerator", () => {
    it("turns the app's chord into Electron's form", () => {
        expect(toAccelerator("Ctrl+K")).toBe("CmdOrCtrl+K")
        expect(toAccelerator("Ctrl+Shift+P")).toBe("CmdOrCtrl+Shift+P")
    })

    it("shows nothing for no chord, rather than an empty accelerator", () => {
        expect(toAccelerator(null)).toBeUndefined()
    })
})

describe("the palette's zoom rows and the menu read the same source", () => {
    it("agree in both views", () => {
        for (const terminalView of [false, true]) {
            const rows = zoomCommands(1, terminalView)
            expect(rows.map((r) => r.kbd ?? null)).toEqual([
                chordFor("zoomIn", { terminalView }),
                chordFor("zoomOut", { terminalView }),
                chordFor("zoomReset", { terminalView })
            ])
        }
    })
})
