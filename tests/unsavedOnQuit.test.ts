import { describe, it, expect, vi, afterEach } from "vitest"
import { actionAt, cleanUnsaved, closePrompt, installPrompt, waitingPrompt } from "../src/main/closePrompt"
import { createInstallFlow, type InstallFlowDeps } from "../src/main/installFlow"
import { createInstallGate, type GateStatus } from "../src/main/installGate"
import { unsavedNames } from "../src/renderer/src/editorSlots"
import { retryableLazy } from "../src/renderer/src/lazyRetry"

// Round 8: quitting with unsaved Editor edits discarded them without a word.
// The edits ride on the SAME close / install questions as running agents -
// one dialog, never two in a row - and Esc/Enter (index 0) stay harmless.

describe("closePrompt with unsaved files", () => {
    it("asks for unsaved files alone, naming the count, with no minimize", () => {
        const p = closePrompt([], ["a.ts"])!
        expect(p.message).toBe("1 file has unsaved changes")
        expect(p.detail).toContain("a.ts")
        expect(p.actions).toEqual(["cancel", "close"])
        expect(p.buttons[0]).toBe("Cancel")
        expect(p.buttons[1]).toMatch(/discard/i)
    })

    it("plural, and long lists are cut to three names", () => {
        const p = closePrompt([], ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"])!
        expect(p.message).toBe("5 files have unsaved changes")
        expect(p.detail).toContain("a.ts, b.ts, c.ts and 2 more")
    })

    it("keeps the agents question when both apply, and says the edits go too", () => {
        const p = closePrompt(["claude", "codex"], ["a.ts"])!
        expect(p.message).toBe("2 agents are still running and 1 file has unsaved changes")
        expect(p.actions).toEqual(["cancel", "minimize", "close"])
        expect(p.buttons[1]).toMatch(/keep running/i)
        expect(p.buttons[2]).toMatch(/discard edits/i)
        expect(p.detail).toContain("claude")
        expect(p.detail).toContain("a.ts")
        expect(p.detail).toMatch(/Keep running does not save them/)
    })

    it("is unchanged with no unsaved files, and null with nothing at all", () => {
        expect(closePrompt(["claude"], [])).toEqual(closePrompt(["claude"]))
        expect(closePrompt([], [])).toBeNull()
    })

    it("Esc/Enter (index 0) and unknown indexes are Cancel in every variant", () => {
        for (const p of [closePrompt([], ["a"])!, closePrompt(["c"], ["a"])!]) {
            expect(actionAt(p, 0)).toBe("cancel")
            expect(actionAt(p, 9)).toBe("cancel")
        }
    })

    it("counts two same-named files from two projects as two", () => {
        expect(closePrompt([], ["index.ts", "index.ts"])!.message).toBe("2 files have unsaved changes")
    })
})

describe("installPrompt / waitingPrompt with unsaved files", () => {
    it("unsaved alone: cancel or restart-and-discard, no wait", () => {
        const p = installPrompt([], ["a.ts"])!
        expect(p.message).toBe("1 file has unsaved changes")
        expect(p.actions).toEqual(["cancel", "install"])
        expect(p.buttons[1]).toMatch(/discard/i)
    })

    it("both: the wait is still offered and the immediate restart says it discards", () => {
        const p = installPrompt(["claude"], ["a.ts"])!
        expect(p.actions).toEqual(["cancel", "wait", "install"])
        expect(p.buttons[2]).toMatch(/discard edits/i)
        expect(p.detail).toMatch(/waits until every file is saved/)
    })

    it("waiting prompt names unsaved files and relabels Restart now", () => {
        const p = waitingPrompt([], ["a.ts"])
        expect(p.message).toMatch(/unsaved files/)
        expect(p.detail).toContain("a.ts")
        expect(p.buttons[2]).toMatch(/discard edits/i)
        expect(p.actions[0]).toBe("keep")
        expect(waitingPrompt(["claude"]).buttons[2]).toBe("Restart now")
    })
})

describe("cleanUnsaved", () => {
    it("treats anything malformed as none, so it cannot block a close", () => {
        expect(cleanUnsaved(undefined)).toEqual([])
        expect(cleanUnsaved("a.ts")).toEqual([])
        expect(cleanUnsaved([1, null, "", "  ", "a.ts"])).toEqual(["a.ts"])
    })

    it("caps count and name length", () => {
        expect(cleanUnsaved(Array(2000).fill("x"))).toHaveLength(500)
        const long = cleanUnsaved(["y".repeat(1000)])[0]
        expect(long.length).toBe(120)
        expect(long.endsWith("…")).toBe(true)
    })
})

describe("installFlow with unsaved files", () => {
    const base = (over: Partial<InstallFlowDeps>, answers: number[]) => {
        const log: string[] = []
        const asked: string[][] = []
        const d: InstallFlowDeps = {
            liveAgents: () => [],
            unsaved: () => ["a.ts"],
            busy: () => [],
            isWaiting: () => false,
            wait: () => log.push("wait"),
            cancel: () => log.push("cancel"),
            install: () => log.push("install"),
            ask: async (p) => {
                asked.push(p.buttons)
                return answers.shift() ?? 0
            },
            ...over
        }
        return { d, log, asked }
    }

    it("asks before installing when only files are unsaved; Esc installs nothing", async () => {
        const { d, log, asked } = base({}, [0])
        await createInstallFlow(d).request()
        expect(asked).toHaveLength(1)
        expect(log).toEqual([])
    })

    it("Restart and discard edits installs", async () => {
        const { d, log } = base({}, [1])
        await createInstallFlow(d).request()
        expect(log).toEqual(["install"])
    })

    it("installs without asking when nothing is running and nothing is unsaved", async () => {
        const { d, log, asked } = base({ unsaved: () => [] }, [])
        await createInstallFlow(d).request()
        expect(asked).toEqual([])
        expect(log).toEqual(["install"])
    })
})

describe("installGate holds while files are unsaved", () => {
    afterEach(() => vi.useRealTimers())

    it("waits with no busy agent while a file is unsaved, installs once it is saved", () => {
        vi.useFakeTimers()
        let unsaved = 1
        let installs = 0
        const reports: GateStatus[] = []
        const g = createInstallGate({
            liveAgentSessions: () => [],
            unsaved: () => unsaved,
            install: () => installs++,
            report: (s) => reports.push(s),
            pollMs: 1000
        })
        g.wait()
        vi.advanceTimersByTime(5000)
        expect(installs).toBe(0)
        expect(g.isWaiting()).toBe(true)
        expect(reports.at(-1)).toEqual({ state: "waiting", busy: 0, unsaved: 1 })
        unsaved = 0
        g.check()
        expect(installs).toBe(1)
        expect(g.isWaiting()).toBe(false)
    })
})

describe("unsavedNames", () => {
    it("collects dirty files across every project's slot", () => {
        const slots = {
            p1: { files: [{ name: "a.ts", dirty: true }, { name: "b.ts", dirty: false }], activePath: null },
            p2: { files: [{ name: "a.ts", dirty: true }], activePath: null }
        }
        expect(unsavedNames(slots)).toEqual(["a.ts", "a.ts"])
        expect(unsavedNames({})).toEqual([])
    })
})

describe("retryableLazy", () => {
    it("builds a fresh lazy after a rejected load, and keeps it after success", async () => {
        const factories: (() => Promise<unknown>)[] = []
        let fail = true
        const r = retryableLazy(
            () => (fail ? Promise.reject(new Error("chunk")) : Promise.resolve({ default: "C" })),
            (f) => {
                factories.push(f)
                return factories.length
            }
        )
        expect(r.current()).toBe(1)
        await expect(factories[0]()).rejects.toThrow("chunk")
        // The rejection replaced the lazy: a retry mounts a new import.
        expect(r.current()).toBe(2)
        fail = false
        await expect(factories[1]()).resolves.toEqual({ default: "C" })
        expect(r.current()).toBe(2)
    })
})
