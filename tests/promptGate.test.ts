import { describe, it, expect } from "vitest"
import { promptGate } from "../src/renderer/src/promptGate"

describe("promptGate", () => {
    it("recognises the trust dialog through ANSI paint", () => {
        const s =
            "\x1b[2J\x1b[H\x1b[1m\x1b[38;5;214mDo you trust the files in this folder?\x1b[0m\r\n" +
            "\x1b[2m/repo/.worktrees/x\x1b[0m\r\n\x1b[36m\u276f 1. Yes, proceed\x1b[0m\r\n  2. No, exit"
        expect(promptGate(s)).toBe("trust")
    })
    it("recognises the newer wording and cursor-forward spacing", () => {
        expect(promptGate("Is this a project you created or one you trust?")).toBe("trust")
        expect(promptGate("1. Yes,\x1b[1CI\x1b[1Ctrust\x1b[1Cthis\x1b[1Cfolder")).toBe("trust")
        expect(promptGate("Allow Claude to work in this folder?")).toBe("trust")
    })
    it("recognises the dialog as the installed Claude Code actually paints it (captured 2026-12-17)", () => {
        // Verbatim bytes from a real first launch in an unseen folder: words are
        // separated by cursor-forward, not spaces.
        const real =
            "Quick\x1b[1Csafety\x1b[1Ccheck:\x1b[1CIs\x1b[1Cthis\x1b[1Ca\x1b[1Cproject\x1b[1Cyou" +
            "\x1b[1Ccreated\x1b[1Cor\x1b[1Cone\x1b[1Cyou\x1b[1Ctrust?\x1b[1C(Like\x1b[1Cyour"
        expect(promptGate(real)).toBe("trust")
    })
    it("recognises the startup dialogs after trust, which Enter would approve", () => {
        expect(promptGate("New MCP server found in .mcp.json: devdeck")).toBe("approval")
        expect(
            promptGate("❯\x1b[1C1.\x1b[1CUse\x1b[1Cthis\x1b[1Cand\x1b[1Call\x1b[1Cfuture\x1b[1CMCP\x1b[1Cservers")
        ).toBe("approval")
        expect(promptGate("WARNING: Claude Code running in Bypass Permissions mode")).toBe("approval")
        expect(promptGate("mcp.json\r\nservers.ts\r\n")).toBe("other")
    })
    it("does not fire on a normal banner or an incidental word", () => {
        expect(promptGate("\x1b[1mClaude Code\x1b[0m v2\r\n> Try \"fix the bug\"\r\n")).toBe("other")
        expect(promptGate("trust.ts\r\nuntrusted.md\r\ntrusted-types.d.ts\r\n")).toBe("other")
        expect(promptGate("")).toBe("other")
    })
})
