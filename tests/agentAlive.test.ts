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

    // createPty always spawns a shell and types the agent's command into it, so
    // the pty's own pid is never the agent. Counting it let any shell whose
    // image is not in SHELL_IMAGES (wsl.exe, a custom shell) read as an agent
    // forever, and Approve typed into the bare shell.
    it("the pty's own process is never the agent, whatever its image", () => {
        expect(agentInConsole([30, 99], 30, 99, NAMES)).toBe(false)
        const odd = new Map(NAMES).set(40, "wsl.exe").set(41, "elvish.exe")
        expect(agentInConsole([40, 99], 40, 99, odd)).toBe(false)
        expect(agentInConsole([41, 99], 41, 99, odd)).toBe(false)
    })

    // Under WSL the agent is a Linux process the console list cannot see; the
    // Windows-side relays must not stand in for it.
    it("WSL's own Windows processes are not an agent", () => {
        const wsl = new Map(NAMES).set(50, "wslhost.exe").set(51, "wsl.exe")
        expect(agentInConsole([10, 50, 51, 99], 10, 99, wsl)).toBe(false)
    })

    // Two answers at once fork two helpers onto one console; each sees the
    // other. A helper - any DevDeck process - is never evidence of an agent.
    it("another probe's helper on the same console is not an agent", () => {
        const two = new Map(NAMES).set(98, "DevDeck.exe")
        expect(agentInConsole([10, 98, 99], 10, 99, two, new Set([98]))).toBe(false)
        // Even one that already left the in-flight set: excluded by image.
        expect(agentInConsole([10, 98, 99], 10, 99, two, new Set(), "devdeck.exe")).toBe(false)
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

    it("concurrent answers on one pane share one probe (one helper on its console)", async () => {
        let forks = 0
        let open!: () => void
        const gate = new Promise<void>((r) => (open = r))
        const deps = {
            ptyPid: () => 10,
            consolePids: async () => {
                forks++
                await gate
                return list()
            },
            processNames: names
        }
        const a = agentAlive("t9", deps)
        const b = agentAlive("t9", deps)
        open()
        expect(await Promise.all([a, b])).toEqual([true, true])
        expect(forks).toBe(1)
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

    it("names only the console's other pids, and skips tasklist when none are left", async () => {
        const asked: number[][] = []
        const spy = async (pids: number[]): Promise<Map<number, string>> => {
            asked.push(pids)
            return NAMES
        }
        expect(await agentAlive("t2", { ptyPid: () => 10, consolePids: list, processNames: spy })).toBe(true)
        expect(asked).toEqual([[11]])
        asked.length = 0
        const bare = async (): Promise<{ pids: number[]; helperPid?: number }> => ({ pids: [10, 99], helperPid: 99 })
        expect(await agentAlive("t2", { ptyPid: () => 10, consolePids: bare, processNames: spy })).toBe(false)
        // A list that does not hold the pty is another console: not asked either.
        const other = async (): Promise<{ pids: number[]; helperPid?: number }> => ({ pids: [11, 99], helperPid: 99 })
        expect(await agentAlive("t2", { ptyPid: () => 10, consolePids: other, processNames: spy })).toBe(false)
        expect(asked).toEqual([])
    })

    it("fails closed when naming the candidates times out or throws", async () => {
        expect(await agentAlive("t3", { ptyPid: () => 10, consolePids: list, processNames: async () => null })).toBe(false)
        expect(
            await agentAlive("t3", {
                ptyPid: () => 10,
                consolePids: list,
                processNames: async () => {
                    throw new Error("tasklist timed out")
                }
            })
        ).toBe(false)
    })
})
