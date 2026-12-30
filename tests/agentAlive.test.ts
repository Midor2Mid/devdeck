import { describe, it, expect, vi } from "vitest"

// agentAlive.ts imports pty.ts for the real pid lookup; every test here passes
// its own, so the native module is never needed.
vi.mock("../src/main/pty", () => ({ ptyPidOf: (): undefined => undefined }))

const { agentAlive, agentInConsole } = await import("../src/main/agentAlive")

const NAMES = new Map<number, string>([
    [10, "cmd.exe"],
    [11, "node.exe"],
    [20, "bash.exe"],
    [21, "bash.exe"],
    [30, "claude.exe"],
    [99, "DevDeck.exe"]
])

describe("agentInConsole", () => {
    it("an agent attached to the shell's console is there", () => {
        expect(agentInConsole([10, 11, 99], 10, 99, NAMES)).toBe(true)
    })

    it("the shell alone, with the helper, is not - the agent exited", () => {
        expect(agentInConsole([10, 99], 10, 99, NAMES)).toBe(false)
    })

    it("Git Bash's wrapper bash is a shell, not an agent", () => {
        expect(agentInConsole([20, 21, 99], 20, 99, NAMES)).toBe(false)
    })

    it("a pty spawned as the agent itself counts its own pid", () => {
        expect(agentInConsole([30, 99], 30, 99, NAMES)).toBe(true)
    })

    it("fails closed: no names, a list without the pty, an unnamed pid", () => {
        expect(agentInConsole([10, 11, 99], 10, 99, null)).toBe(false)
        expect(agentInConsole([11, 99], 10, 99, NAMES)).toBe(false)
        expect(agentInConsole([10, 77, 99], 10, 99, NAMES)).toBe(false)
    })
})

describe("agentAlive", () => {
    const list = async (): Promise<{ pids: number[]; helperPid?: number }> => ({ pids: [10, 11, 99], helperPid: 99 })
    const names = async (): Promise<Map<number, string>> => NAMES

    it("reads the console of the pty's own pid", async () => {
        const seen: number[] = []
        const r = await agentAlive("t1", {
            ptyPid: () => 10,
            consolePids: async (pid) => {
                seen.push(pid)
                return list()
            },
            processNames: names
        })
        expect(r).toBe(true)
        expect(seen).toEqual([10])
    })

    it("fails closed when there is no pid, no console list, no tasklist, or a throw", async () => {
        expect(await agentAlive("t1", { ptyPid: () => undefined, consolePids: list, processNames: names })).toBe(false)
        expect(
            await agentAlive("t1", { ptyPid: () => 10, consolePids: async () => ({ pids: [] }), processNames: names })
        ).toBe(false)
        expect(await agentAlive("t1", { ptyPid: () => 10, consolePids: list, processNames: async () => null })).toBe(false)
        expect(
            await agentAlive("t1", {
                ptyPid: () => 10,
                consolePids: async () => {
                    throw new Error("helper killed")
                },
                processNames: names
            })
        ).toBe(false)
    })
})
