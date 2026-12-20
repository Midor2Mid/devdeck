import { describe, it, expect } from "vitest"
import { ptyCreateOpts } from "../src/renderer/src/paneSpawn"

const SHELL_SPEC = { file: "cmd.exe", args: [] }

describe("ptyCreateOpts", () => {
    it("a plain shell gets no env, agent or key", () => {
        const o = ptyCreateOpts({
            termId: "t1",
            cmd: "npm run dev",
            cwd: "/repo",
            cols: 80,
            rows: 24,
            projectId: "p1",
            agentId: "shell",
            preset: undefined,
            mcp: { enabled: true, token: "tok" },
            shell: SHELL_SPEC
        })
        expect(o).toEqual({
            id: "t1",
            cwd: "/repo",
            initialCommand: "npm run dev",
            shell: SHELL_SPEC,
            cols: 80,
            rows: 24,
            env: undefined,
            agentId: undefined,
            keyEnv: undefined,
            projectId: "p1"
        })
    })

    it("an agent gets its model env, the MCP token and its key name", () => {
        const o = ptyCreateOpts({
            termId: "t2",
            cmd: undefined,
            cwd: "/repo",
            cols: 100,
            rows: 30,
            projectId: "p1",
            agentId: "claude",
            preset: { model: "opus", modelEnv: "ANTHROPIC_MODEL", apiKeyEnv: "ANTHROPIC_API_KEY" },
            mcp: { enabled: true, token: "tok" },
            shell: SHELL_SPEC
        })
        expect(o?.env).toEqual({ ANTHROPIC_MODEL: "opus", DEVDECK_MCP_TOKEN: "tok" })
        expect(o?.agentId).toBe("claude")
        expect(o?.keyEnv).toBe("ANTHROPIC_API_KEY")
    })

    it("no shell, no spawn", () => {
        expect(
            ptyCreateOpts({
                termId: "t3",
                cwd: "/repo",
                cols: 80,
                rows: 24,
                projectId: undefined,
                agentId: "shell",
                preset: undefined,
                mcp: { enabled: false, token: "" },
                shell: null
            })
        ).toBeNull()
    })

    it("a launch's model choice wins over the preset's default, CLI default included", () => {
        const base = {
            termId: "t3",
            cmd: undefined,
            cwd: "/repo",
            cols: 80,
            rows: 24,
            projectId: "p1",
            agentId: "claude",
            preset: { model: "claude-opus-4-8", modelEnv: "ANTHROPIC_MODEL", apiKeyEnv: "" },
            mcp: { enabled: false, token: "" },
            shell: SHELL_SPEC
        }
        expect(ptyCreateOpts({ ...base, model: "sonnet" })?.env).toEqual({ ANTHROPIC_MODEL: "sonnet" })
        expect(ptyCreateOpts({ ...base, model: "" })?.env).toBeUndefined()
        expect(ptyCreateOpts(base)?.env).toEqual({ ANTHROPIC_MODEL: "claude-opus-4-8" })
    })
})
