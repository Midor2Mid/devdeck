import { describe, it, expect } from "vitest"
import { busyShells, workNames } from "../src/main/shellBusy"
import { closePrompt } from "../src/main/closePrompt"
import { runningConfirm, runningSentence } from "../src/renderer/src/closeGuard"

const NAMES = new Map<number, string>([
    [10, "powershell.exe"],
    [11, "node.exe"],
    [12, "esbuild.exe"],
    [20, "bash.exe"],
    [21, "bash.exe"],
    [30, "cmd.exe"],
    [31, "PING.EXE"],
    [99, "DevDeck.exe"]
])

describe("workNames", () => {
    it("drops the shell itself and the helper that asked", () => {
        expect(workNames([10, 99], 10, 99, NAMES)).toEqual([])
    })

    it("names the processes doing work, without .exe, sorted and unique", () => {
        expect(workNames([10, 11, 12, 11, 99], 10, 99, NAMES)).toEqual(["esbuild", "node"])
        expect(workNames([30, 31, 99], 30, 99, NAMES)).toEqual(["ping"])
    })

    it("does not count Git Bash's wrapper bash as work", () => {
        expect(workNames([20, 21, 99], 20, 99, NAMES)).toEqual([])
    })

    it("keeps an attached process tasklist did not name", () => {
        expect(workNames([10, 77, 99], 10, 99, NAMES)).toEqual(["a process"])
    })

    it("reports nothing when names are unavailable, rather than guess", () => {
        expect(workNames([20, 21, 99], 20, 99, null)).toEqual([])
    })
})

describe("busyShells", () => {
    const pids: Record<string, number> = { a: 10, b: 20, c: 30 }
    const consoles: Record<number, number[]> = { 10: [10, 11, 99], 20: [20, 21, 99], 30: [30, 99] }
    const deps = {
        shellPid: (id: string) => pids[id],
        consolePids: async (pid: number) => ({ pids: consoles[pid] ?? [], helperPid: 99 }),
        processNames: async () => NAMES
    }

    it("returns only the shells running something", async () => {
        expect(await busyShells(["a", "b", "c"], deps)).toEqual({ a: ["node"] })
    })

    it("skips agents and unknown ids, and never asks tasklist for idle shells", async () => {
        let asked = false
        const got = await busyShells(["c", "agent", "gone"], {
            ...deps,
            processNames: async () => {
                asked = true
                return NAMES
            }
        })
        expect(got).toEqual({})
        expect(asked).toBe(false)
    })

    it("asks tasklist only for the pids beyond each shell and its helper", async () => {
        const asked: number[][] = []
        await busyShells(["a", "b", "c"], {
            ...deps,
            processNames: async (p: number[]) => {
                asked.push(p)
                return NAMES
            }
        })
        expect(asked).toEqual([[11, 21]])
    })

    it("fails open when the console check finds nothing", async () => {
        expect(await busyShells(["a"], { ...deps, consolePids: async () => ({ pids: [] }) })).toEqual({})
    })
})

describe("closePrompt with busy shells", () => {
    it("asks when only a shell is running something, and names it", () => {
        const p = closePrompt([], [], [["node"]])!
        expect(p.message).toBe("1 terminal is still running a process")
        expect(p.detail).toContain("Closing DevDeck stops what a terminal is running: node.")
        expect(p.actions).toEqual(["cancel", "minimize", "close"])
    })

    it("joins agents, shells and files in one headline", () => {
        const p = closePrompt(["claude"], ["a.ts"], [["node"], ["ping"]])!
        expect(p.message).toBe(
            "1 agent is still running, 2 terminals are still running processes and 1 file has unsaved changes"
        )
        expect(p.detail).toContain("It also stops what your terminals are running: node, ping.")
        expect(p.detail).toContain("a.ts")
    })

    it("is unchanged for agents alone", () => {
        const p = closePrompt(["claude"])!
        expect(p.message).toBe("1 agent is still running")
        expect(p.detail).toContain("The agent keeps running only while DevDeck is open")
    })

    it("stays silent with nothing running", () => {
        expect(closePrompt([], [], [])).toBeNull()
    })
})

describe("closeGuard copy", () => {
    const label = (id: string): string => ({ t1: "shell 1", t2: "shell 2" })[id] ?? "session"

    it("asks nothing when no pane is busy", () => {
        expect(runningConfirm({}, label)).toBeNull()
        expect(runningSentence({ t1: [] }, label)).toBe("")
    })

    it("names one busy pane and what runs in it", () => {
        const c = runningConfirm({ t1: ["node", "esbuild"] }, label)!
        expect(c.message).toBe('"shell 1" is still running node and esbuild. Closing stops it, and Undo cannot bring it back.')
        expect(c.danger).toBe(true)
    })

    it("lists several busy panes", () => {
        expect(runningSentence({ t1: ["node"], t2: ["ping"] }, label)).toBe(
            '2 terminals are still running something: "shell 1" (node), "shell 2" (ping). Closing stops them, and Undo cannot bring them back.'
        )
    })
})
