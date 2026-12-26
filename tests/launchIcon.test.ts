import { describe, it, expect } from "vitest"
import { presetIcon } from "../src/renderer/src/launchIcon"
import { RECOMMENDED_COMMANDS } from "../src/renderer/src/settings"

describe("presetIcon", () => {
    it("draws every shipped starter glyph from the icon set", () => {
        for (const p of RECOMMENDED_COMMANDS) expect(presetIcon(p.icon, p.runMode)).not.toBeNull()
    })
    it("maps the shipped glyphs", () => {
        expect(presetIcon("\u26a1", "agent")).toBe("zap")
        expect(presetIcon("\u26a1\ufe0f", "agent")).toBe("zap")
        expect(presetIcon("\u2692", "normal")).toBe("hammer")
        expect(presetIcon("\u2713", "normal")).toBe("check")
        expect(presetIcon("\u25b6", "normal")).toBe("play")
    })
    it("a blank icon gets the mode's default", () => {
        expect(presetIcon("", "normal")).toBe("terminal")
        expect(presetIcon(" ", "agent")).toBe("sparkle")
    })
    it("a user's own glyph is left to print as text", () => {
        expect(presetIcon("\ud83d\ude80", "agent")).toBeNull()
    })
})
