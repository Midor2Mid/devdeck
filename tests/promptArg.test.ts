import { describe, it, expect } from "vitest"
import { acceptsPromptArg, RECOMMENDED_COMMANDS } from "../src/renderer/src/settings"

describe("acceptsPromptArg", () => {
    it("is on for the shipped Claude and Codex presets, off for the rest", () => {
        const on = RECOMMENDED_COMMANDS.filter((a) => acceptsPromptArg(a)).map((a) => a.id)
        expect(on).toEqual(["claude", "claude-opus", "claude-yolo", "codex"])
    })

    it("derives from the executable for a preset saved before the flag existed", () => {
        expect(acceptsPromptArg({ command: "claude" })).toBe(true)
        expect(acceptsPromptArg({ command: "claude --dangerously-skip-permissions" })).toBe(true)
        expect(acceptsPromptArg({ command: "codex.cmd" })).toBe(true)
        expect(acceptsPromptArg({ command: "aider" })).toBe(false)
        expect(acceptsPromptArg({ command: "npx claude" })).toBe(false)
        expect(acceptsPromptArg({ command: "" })).toBe(false)
    })

    it("lets an explicit flag win either way", () => {
        expect(acceptsPromptArg({ command: "claude", promptArg: false })).toBe(false)
        expect(acceptsPromptArg({ command: "my-agent", promptArg: true })).toBe(true)
    })
})
