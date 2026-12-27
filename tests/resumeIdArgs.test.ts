import { describe, it, expect } from "vitest"
import {
    resumeIdArgsFor,
    resumeByIdCommand,
    migrateResumeIdArgs,
    repairFlaggedResume,
    patchAgent,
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

    it("matches on the executable, so a Claude preset with flags resumes too", () => {
        expect(resumeIdArgsFor("claude --dangerously-skip-permissions")).toBe("--resume {id}")
        expect(resumeIdArgsFor("claude --model opus")).toBe("--resume {id}")
        expect(resumeIdArgsFor("C:\\tools\\claude.exe --verbose")).toBe("--resume {id}")
    })

    it("does not match a different program whose name starts with it", () => {
        expect(resumeIdArgsFor("claude-yolo")).toBe("")
        expect(resumeIdArgsFor("claudette")).toBe("")
    })

    it("adds nothing to a command that already picks its conversation", () => {
        expect(resumeIdArgsFor("claude --continue")).toBe("")
        expect(resumeIdArgsFor("claude -r abc")).toBe("")
        expect(resumeIdArgsFor("claude -p hello")).toBe("")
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

    it("refuses an id that would be read as a flag (leading hyphen)", () => {
        const preset = { command: "claude", resumeIdArgs: "--resume {id}" }
        expect(resumeByIdCommand(preset, "-x")).toBeUndefined()
        expect(resumeByIdCommand(preset, "--dangerously-skip-permissions")).toBeUndefined()
    })

    it("substitutes every {id} in the template", () => {
        const preset = { command: "tool", resumeIdArgs: "--resume {id} --name {id}" }
        expect(resumeByIdCommand(preset, "abc")).toBe("tool --resume abc --name abc")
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

    it("ships --resume {id} on claude", () => {
        expect(byId("claude")?.resumeIdArgs).toBe("--resume {id}")
        // Retired from the starter set (a model is a launch choice now); an
        // existing install's copy is untouched, so it is not shipped here.
        expect(byId("claude-opus")).toBeUndefined()
    })

    it("ships resume on claude-yolo, which most sessions run", () => {
        expect(byId("claude-yolo")?.resumeIdArgs).toBe("--resume {id}")
        expect(byId("claude-yolo")?.resumeArgs).toBe("--continue")
    })

    it("leaves codex and gemini without one", () => {
        expect(byId("codex")?.resumeIdArgs ?? "").toBe("")
        expect(byId("gemini")?.resumeIdArgs ?? "").toBe("")
    })
})

describe("patchAgent (the editor's save path) keeps the resume-by-id opt-out", () => {
    it("saves a cleared field as an empty string, and migration then leaves it", () => {
        const before: Row[] = [{ id: "claude", command: "claude", resumeIdArgs: "--resume {id}" }]
        const saved = patchAgent(before, 0, { resumeIdArgs: "" })
        expect(Object.prototype.hasOwnProperty.call(saved[0], "resumeIdArgs")).toBe(true)
        expect(saved[0].resumeIdArgs).toBe("")
        // Round trip through JSON, as settings.json does, then the load-time migration.
        const loaded = migrateResumeIdArgs<Row>(JSON.parse(JSON.stringify(saved)))
        expect(loaded[0].resumeIdArgs).toBe("")
    })

    it("only touches the row it was asked to", () => {
        const rows: Row[] = [{ id: "a", command: "x" }, { id: "b", command: "y" }]
        expect(patchAgent(rows, 1, { command: "z" })).toEqual([{ id: "a", command: "x" }, { id: "b", command: "z" }])
    })
})

describe("repairFlaggedResume (once per install: presets the old exact-match migration blanked)", () => {
    type P = { id: string; command: string; resumeArgs: string; resumeIdArgs?: string }

    it("fills both fields on a Claude preset with flags that was saved blank", () => {
        const { agents, changed } = repairFlaggedResume<P>([
            { id: "claude-yolo", command: "claude --dangerously-skip-permissions", resumeArgs: "", resumeIdArgs: "" }
        ])
        expect(changed).toBe(true)
        expect(agents[0].resumeIdArgs).toBe("--resume {id}")
        expect(agents[0].resumeArgs).toBe("--continue")
    })

    it("leaves plain claude alone: its blank IS an opt-out, the old migration handled it", () => {
        const { agents, changed } = repairFlaggedResume<P>([
            { id: "claude", command: "claude", resumeArgs: "", resumeIdArgs: "" }
        ])
        expect(changed).toBe(false)
        expect(agents[0].resumeIdArgs).toBe("")
    })

    it("keeps values the user set, and other programs", () => {
        const { agents, changed } = repairFlaggedResume<P>([
            { id: "a", command: "claude --model opus", resumeArgs: "--mine", resumeIdArgs: "--r {id}" },
            { id: "g", command: "gemini --yolo", resumeArgs: "", resumeIdArgs: "" }
        ])
        expect(changed).toBe(false)
        expect(agents[0]).toMatchObject({ resumeArgs: "--mine", resumeIdArgs: "--r {id}" })
        expect(agents[1]).toMatchObject({ resumeArgs: "", resumeIdArgs: "" })
    })
})
