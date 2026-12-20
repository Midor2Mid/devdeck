import { describe, it, expect } from "vitest"
import { setsClaudeConfigDir } from "../src/renderer/src/envNotes"

describe("setsClaudeConfigDir", () => {
    it("is false for an ordinary env", () => {
        expect(setsClaudeConfigDir([{ key: "NODE_ENV", enabled: true }, { key: "", enabled: true }])).toBe(false)
    })
    it("matches the name whatever its case or padding, as Windows does", () => {
        expect(setsClaudeConfigDir([{ key: "CLAUDE_CONFIG_DIR", enabled: true }])).toBe(true)
        expect(setsClaudeConfigDir([{ key: "  claude_config_dir ", enabled: true }])).toBe(true)
    })
    it("ignores a disabled row, which is never injected", () => {
        expect(setsClaudeConfigDir([{ key: "CLAUDE_CONFIG_DIR", enabled: false }])).toBe(false)
    })
    it("treats a row with no enabled flag as enabled", () => {
        expect(setsClaudeConfigDir([{ key: "CLAUDE_CONFIG_DIR" }])).toBe(true)
    })
    it("does not match a name that merely contains it", () => {
        expect(setsClaudeConfigDir([{ key: "MY_CLAUDE_CONFIG_DIR", enabled: true }])).toBe(false)
    })
})
