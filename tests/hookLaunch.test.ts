import { describe, it, expect } from "vitest"
import { withHookSettings, quotePathFor, isClaudeCommand } from "../src/shared/hookLaunch"
import { withInitialPrompt, cardLaunchPrompt } from "../src/shared/launchPrompt"

// The real shape of the path: %APPDATA%\devdeck\claude-hooks.json, under a user
// profile that may well contain a space.
const SPACED = "C:\\Users\\Jo Bloggs\\AppData\\Roaming\\devdeck\\claude-hooks.json"
const PLAIN = "C:\\Users\\jo\\AppData\\Roaming\\devdeck\\claude-hooks.json"

describe("the --settings flag on a Claude launch line", () => {
    it("quotes a path with spaces for each shell", () => {
        expect(withHookSettings("claude", SPACED, "pwsh")).toBe(`claude --settings '${SPACED}'`)
        expect(withHookSettings("claude", SPACED, "cmd")).toBe(`claude --settings "${SPACED}"`)
        expect(withHookSettings("claude", SPACED, "posix")).toBe(`claude --settings '${SPACED}'`)
    })

    it("quotes a path without spaces too, so the shape never depends on the profile name", () => {
        expect(withHookSettings("claude", PLAIN, "pwsh")).toBe(`claude --settings '${PLAIN}'`)
    })

    it("lands BEFORE the initial prompt, for every shell", () => {
        // The renderer builds `claude '<task>'`; main splices the flag in later.
        // Claude reads the trailing quoted text as its positional prompt, so the
        // flag must not come after it.
        for (const shell of ["pwsh", "cmd", "posix"] as const) {
            const line = withInitialPrompt("claude", cardLaunchPrompt("Fix the login redirect"), shell)
            expect(line).not.toBeNull()
            const out = withHookSettings(line!, SPACED, shell)
            const flagAt = out.indexOf("--settings")
            const promptAt = out.indexOf("Task: Fix the login redirect")
            expect(flagAt).toBeGreaterThan(0)
            expect(promptAt).toBeGreaterThan(flagAt)
            // The prompt part is byte-for-byte what withInitialPrompt produced.
            expect(out.endsWith(line!.slice("claude".length))).toBe(true)
        }
    })

    it("keeps preset flags after the program word, and the flag goes first", () => {
        expect(withHookSettings("claude --dangerously-skip-permissions", PLAIN, "pwsh")).toBe(
            `claude --settings '${PLAIN}' --dangerously-skip-permissions`
        )
        expect(withHookSettings("claude --resume abc-123", PLAIN, "cmd")).toBe(
            `claude --settings "${PLAIN}" --resume abc-123`
        )
    })

    it("accepts claude.exe / claude.cmd and a path to them", () => {
        expect(withHookSettings("claude.cmd", PLAIN, "cmd")).toBe(`claude.cmd --settings "${PLAIN}"`)
        expect(withHookSettings("C:\\tools\\claude.exe -c", PLAIN, "pwsh")).toBe(
            `C:\\tools\\claude.exe --settings '${PLAIN}' -c`
        )
    })

    it("leaves every non-Claude line alone", () => {
        for (const cmd of ["codex", "gemini", "npm run dev", "claude-code-router start", ""]) {
            expect(withHookSettings(cmd, PLAIN, "pwsh")).toBe(cmd)
        }
    })

    it("leaves a quoted program word alone rather than guess the shell's call syntax", () => {
        const line = `"C:\\Program Files\\claude.exe" --x`
        expect(withHookSettings(line, PLAIN, "pwsh")).toBe(line)
    })

    it("respects a --settings the user already put on the preset", () => {
        const line = "claude --settings my.json"
        expect(withHookSettings(line, PLAIN, "pwsh")).toBe(line)
        expect(withHookSettings("claude --settings=my.json", PLAIN, "pwsh")).toBe("claude --settings=my.json")
    })

    it("still adds the flag when only the TASK mentions --settings", () => {
        const line = withInitialPrompt("claude", "Task: add a --settings option", "pwsh")!
        expect(withHookSettings(line, PLAIN, "pwsh")).toContain(`--settings '${PLAIN}' '`)
    })

    it("adds nothing for a shell whose quoting it does not know", () => {
        expect(withHookSettings("claude", PLAIN, "unknown")).toBe("claude")
    })
})

describe("a path that cannot be quoted with certainty is refused, not escaped", () => {
    // A look-alike in a prompt is the same sentence to the model; in a path it
    // names a different file. So these get no flag and the pane runs un-hooked.
    const bad = [
        "C:\\Users\\O'Neil\\AppData\\Roaming\\devdeck\\claude-hooks.json",
        "C:\\Users\\a%PATH%b\\claude-hooks.json",
        "C:\\Users\\wow!\\claude-hooks.json",
        "C:\\Users\\Bob&Ann\\claude-hooks.json",
        "C:\\Users\\x (work)\\claude-hooks.json",
        'C:\\Users\\a"b\\claude-hooks.json',
        "C:\\Users\\a`b\\claude-hooks.json",
        "C:\\Users\\$env\\claude-hooks.json",
        "C:\\Users\\a\nb\\claude-hooks.json",
        "C:\\Users\\O’Neil\\claude-hooks.json"
    ]
    for (const p of bad) {
        it(`refuses ${JSON.stringify(p)}`, () => {
            for (const shell of ["pwsh", "cmd", "posix"] as const) {
                expect(quotePathFor(p, shell)).toBeNull()
                expect(withHookSettings("claude", p, shell)).toBe("claude")
            }
        })
    }

    it("refuses an empty path", () => {
        expect(quotePathFor("", "pwsh")).toBeNull()
    })
})

describe("isClaudeCommand (shared with the Board)", () => {
    it("matches the program word, not the flags", () => {
        expect(isClaudeCommand("claude --dangerously-skip-permissions")).toBe(true)
        expect(isClaudeCommand("CLAUDE.EXE")).toBe(true)
        expect(isClaudeCommand("codex claude")).toBe(false)
    })
})
