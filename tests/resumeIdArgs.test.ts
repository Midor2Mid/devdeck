import { describe, it, expect } from "vitest"
import {
    resumeIdArgsFor,
    resumeByIdCommand,
    migrateResumeIdArgs,
    RECOMMENDED_COMMANDS
} from "../src/renderer/src/settings"

describe("resumeIdArgsFor (which CLIs can be resumed by id)", () => {
    it("knows Claude", () => {
        expect(resumeIdArgsFor("claude")).toBe("--resume {id}")
    })

    it("ignores case and surrounding space, the way a hand-typed command arrives", () => {
        expect(resumeIdArgsFor("  Claude ")).toBe("--resume {id}")
    })

    it("does not know Codex — the installed CLI has no `resume` subcommand", () => {
        expect(resumeIdArgsFor("codex")).toBe("")
    })

    it("does not guess at a command it has never heard of", () => {
        expect(resumeIdArgsFor("my-agent")).toBe("")
        expect(resumeIdArgsFor("")).toBe("")
    })

    it("does not match a command that merely starts with a known one", () => {
        // claude-yolo's command carries flags; resuming it by id is not shipped.
        expect(resumeIdArgsFor("claude --dangerously-skip-permissions")).toBe("")
    })
})

describe("resumeByIdCommand", () => {
    it("builds the command for a known conversation", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume {id}" }, "abc-123")).toBe(
            "claude --resume abc-123"
        )
    })

    it("refuses a preset with no template rather than appending a bare id", () => {
        expect(resumeByIdCommand({ command: "claude" }, "abc-123")).toBeUndefined()
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "" }, "abc-123")).toBeUndefined()
    })

    it("refuses a template with no placeholder — that is a misconfiguration, not a command", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume" }, "abc")).toBeUndefined()
    })

    it("refuses a blank session id", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume {id}" }, "")).toBeUndefined()
    })

    it("refuses a preset with no command", () => {
        expect(resumeByIdCommand({ command: "  ", resumeIdArgs: "--resume {id}" }, "abc")).toBeUndefined()
    })

    it("refuses an id that is not a plain token — the result is a shell command line", () => {
        const preset = { command: "claude", resumeIdArgs: "--resume {id}" }
        expect(resumeByIdCommand(preset, "abc; rm -rf ~")).toBeUndefined()
        expect(resumeByIdCommand(preset, "abc def")).toBeUndefined()
        expect(resumeByIdCommand(preset, "abc&calc")).toBeUndefined()
        expect(resumeByIdCommand(preset, "abc|x")).toBeUndefined()
        expect(resumeByIdCommand(preset, "$(whoami)")).toBeUndefined()
    })

    it("accepts the id shapes the CLI writes (letters, digits, underscore, hyphen)", () => {
        const preset = { command: "claude", resumeIdArgs: "--resume {id}" }
        expect(resumeByIdCommand(preset, "a1_B-2")).toBe("claude --resume a1_B-2")
    })
})

type Row = { id: string; command: string; resumeIdArgs?: string }

describe("migrateResumeIdArgs (filling the field on a settings.json written before it existed)", () => {
    it("fills an absent field for a known command", () => {
        const out = migrateResumeIdArgs<Row>([{ id: "claude", command: "claude" }])
        expect(out[0].resumeIdArgs).toBe("--resume {id}")
    })

    it("fills it for a RENAMED preset, because it matches on the command", () => {
        const out = migrateResumeIdArgs<Row>([{ id: "my-claude", command: "claude" }])
        expect(out[0].resumeIdArgs).toBe("--resume {id}")
    })

    it("keeps a value the user set", () => {
        const out = migrateResumeIdArgs<Row>([{ id: "claude", command: "claude", resumeIdArgs: "--mine {id}" }])
        expect(out[0].resumeIdArgs).toBe("--mine {id}")
    })

    it("keeps a deliberate opt-out — an EMPTY string is a choice, not an absence", () => {
        const out = migrateResumeIdArgs<Row>([{ id: "claude", command: "claude", resumeIdArgs: "" }])
        expect(out[0].resumeIdArgs).toBe("")
    })

    it("leaves an unknown command alone rather than guessing", () => {
        const out = migrateResumeIdArgs<Row>([{ id: "mine", command: "my-agent" }])
        expect(out[0].resumeIdArgs).toBe("")
    })
})

describe("shipped presets carry the template only where it is true", () => {
    const byId = (id: string) => RECOMMENDED_COMMANDS.find((a) => a.id === id)

    it("ships --resume {id} on claude and claude-opus", () => {
        expect(byId("claude")?.resumeIdArgs).toBe("--resume {id}")
        expect(byId("claude-opus")?.resumeIdArgs).toBe("--resume {id}")
    })

    it("leaves codex, gemini and claude-yolo without one", () => {
        expect(byId("codex")?.resumeIdArgs ?? "").toBe("")
        expect(byId("gemini")?.resumeIdArgs ?? "").toBe("")
        expect(byId("claude-yolo")?.resumeIdArgs ?? "").toBe("")
    })
})
