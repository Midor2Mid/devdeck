import { describe, it, expect } from "vitest"
import { createInstallFlow, type InstallFlowDeps } from "../src/main/installFlow"
import { actionAt, closePrompt } from "../src/main/closePrompt"

// `requestInstall` was inline in index.ts; the review asked for its re-entry
// guard and its index -> action fallback to be tested, so it lives here now.

function deps(over: Partial<InstallFlowDeps> & { answers?: number[] } = {}) {
    const log: string[] = []
    let waiting = false
    const answers = over.answers ?? []
    const asked: string[][] = []
    const d: InstallFlowDeps = {
        liveAgents: () => ["claude"],
        busy: () => ["claude"],
        isWaiting: () => waiting,
        wait: () => {
            waiting = true
            log.push("wait")
        },
        cancel: () => {
            waiting = false
            log.push("cancel")
        },
        install: () => log.push("install"),
        ask: async (p) => {
            asked.push(p.buttons)
            return answers.shift() ?? 0
        },
        ...over
    }
    return { d, log, asked, setWaiting: (v: boolean) => (waiting = v) }
}

describe("actionAt", () => {
    it("maps an index the prompt does not know to its first (harmless) action", () => {
        const p = closePrompt(["claude"])!
        expect(actionAt(p, 2)).toBe("close")
        expect(actionAt(p, 7)).toBe("cancel")
        expect(actionAt(p, -1)).toBe("cancel")
    })
})

describe("installFlow", () => {
    it("installs without asking when no agent is running", async () => {
        const { d, log, asked } = deps({ liveAgents: () => [] })
        await createInstallFlow(d).request()
        expect(log).toEqual(["install"])
        expect(asked).toEqual([])
    })

    it("Cancel (or Esc) installs nothing", async () => {
        const { d, log } = deps({ answers: [0] })
        await createInstallFlow(d).request()
        expect(log).toEqual([])
    })

    it("an out-of-range answer is treated as Cancel", async () => {
        const { d, log } = deps({ answers: [9] })
        await createInstallFlow(d).request()
        expect(log).toEqual([])
    })

    it("Install when agents are done arms the gate; Restart now installs", async () => {
        const a = deps({ answers: [1] })
        await createInstallFlow(a.d).request()
        expect(a.log).toEqual(["wait"])
        const b = deps({ answers: [2] })
        await createInstallFlow(b.d).request()
        expect(b.log).toEqual(["install"])
    })

    it("while waiting, asks the waiting question; Restart now cancels the wait then installs", async () => {
        const { d, log, asked, setWaiting } = deps({ answers: [2] })
        setWaiting(true)
        await createInstallFlow(d).request()
        expect(asked[0][0]).toBe("Keep waiting")
        expect(log).toEqual(["cancel", "install"])
    })

    it("a second request while a dialog is open is ignored", async () => {
        let release: (n: number) => void = () => {}
        const { d, log } = deps({
            ask: () => new Promise<number>((r) => (release = r))
        })
        const flow = createInstallFlow(d)
        const first = flow.request()
        await flow.request()
        release(2)
        await first
        expect(log).toEqual(["install"])
    })

    it("a throwing dialog releases the guard", async () => {
        let n = 0
        const { d } = deps({
            ask: async () => {
                if (n++ === 0) throw new Error("no window")
                return 0
            }
        })
        const flow = createInstallFlow(d)
        await expect(flow.request()).rejects.toThrow()
        await flow.request()
        expect(n).toBe(2)
    })
})
