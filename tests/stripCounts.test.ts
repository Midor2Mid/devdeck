import { describe, it, expect } from "vitest"
import { tabBadges } from "../src/renderer/src/tabStrip"

describe("tabBadges", () => {
    const claude = { name: "Claude", badge: "CLAUDE" }
    const codex = { name: "Codex", badge: "CODEX" }

    it("shows the agent a renamed tab no longer names", () => {
        expect(tabBadges("Fix login bug", [claude])).toEqual(["CLAUDE"])
    })

    it("leaves off a badge the name already says", () => {
        expect(tabBadges("claude 1", [claude])).toEqual([])
        expect(tabBadges("shell 1", [])).toEqual([])
    })

    it("one per distinct agent, at most two", () => {
        const gemini = { name: "Gemini", badge: "GEMINI" }
        expect(tabBadges("pair", [claude, claude, codex, gemini])).toEqual(["CLAUDE", "CODEX"])
    })

    it("does not treat an empty agent name as said", () => {
        expect(tabBadges("work", [{ name: "", badge: "X" }])).toEqual(["X"])
    })
})
