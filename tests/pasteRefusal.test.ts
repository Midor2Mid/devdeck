import { describe, it, expect, vi, beforeEach } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { useToasts } from "../src/renderer/src/toast"
import { leaf } from "../src/renderer/src/layout"
import { setPasting, isPasting } from "../src/renderer/src/pasting"

// While main paces a paste into a pane, its input queue CONSUMES any other
// input (main/ptyWriteQueue.ts). The approval buttons and the broadcast report
// what they sent, so they must refuse up front rather than toast "Sent" for a
// write main is about to drop (round-9-review-A-3 N2). Same seam as
// tests/seen.test.ts: the real store, a stubbed `window.api`, every pty write
// recorded so "nothing was sent" is an observed absence, not an assumption.

const inputs: { termId: string; data: string }[] = []

function stubApi(): void {
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            // Main's decision gate, passing: these suites test what the store does
            // around an accepted answer. tests/decisionAnswer.test.ts tests the gate.
            decisions: {
                onChanged: (): (() => void) => (): void => undefined,
                // Main's answerDecision refuses while a paste drains (it owns
                // that check now); the renderer's pasting flag stands in for it.
                answer: async (termId: string, _id: string, data: string): Promise<{ ok: boolean; reason?: string }> => {
                    if (isPasting(termId)) return { ok: false, reason: "pasting" }
                    ;(globalThis as unknown as { window: { api: { pty: { input: (t: string, d: string) => void } } } }).window.api.pty.input(termId, data)
                    return { ok: true }
                }
            },
            pty: {
                onData: (): (() => void) => (): void => undefined,
                onExit: (): (() => void) => (): void => undefined,
                kill: (): void => undefined,
                input: (termId: string, data: string): void => {
                    inputs.push({ termId, data })
                }
            },
            attention: { onDeclared: (): (() => void) => (): void => undefined },
            triggers: { onFired: (): (() => void) => (): void => undefined },
            settings: { save: (): void => undefined },
            ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] }
        }
    }
}

function seed(): void {
    useStore.setState({
        seen: {},
        answered: {},
        activeId: "p1",
        projects: [{ id: "p1", path: "C:/p", name: "p" }] as never,
        termAgents: { t1: "claude", t2: "claude" },
        agentStatus: { t1: "attention", t2: "attention" },
        tabsByProject: {
            p1: [
                { id: "tab1", name: "one", root: leaf("t1") },
                { id: "tab2", name: "two", root: leaf("t2") }
            ]
        } as never,
        activeTabByProject: { p1: "tab1" },
        activePaneByProject: { p1: "t1" }
    })
}

const toasts = (): string[] => useToasts.getState().toasts.map((t) => t.text)

describe("desktop senders refuse while a paste drains into the pane", () => {
    beforeEach(() => {
        vi.useRealTimers()
        inputs.length = 0
        stubApi()
        useToasts.setState({ toasts: [] })
        setPasting("t1", false)
        setPasting("t2", false)
        seed()
    })

    it("respondApproval writes nothing, records no answer, and says why", async () => {
        setPasting("t1", true)
        await useStore.getState().respondApproval("t1", "y\r", "d1")
        expect(inputs).toEqual([])
        expect(useStore.getState().answered.t1).toBeUndefined()
        expect(toasts()).toHaveLength(1)
        expect(toasts()[0]).toMatch(/not sent/i)
        expect(toasts()[0]).toMatch(/paste/i)
        expect(toasts()[0]).not.toMatch(/^Sent/)
    })

    it("the approval stays answerable: once the paste ends it goes through", async () => {
        setPasting("t1", true)
        await useStore.getState().respondApproval("t1", "y\r", "d1")
        setPasting("t1", false)
        await useStore.getState().respondApproval("t1", "y\r", "d1")
        expect(inputs).toEqual([{ termId: "t1", data: "y\r" }])
        expect(useStore.getState().answered.t1?.keys).toBe("y\r")
    })

    it("broadcast skips the pasting pane, sends to the rest, and names the skipped one", () => {
        setPasting("t1", true)
        useStore.getState().broadcast(["t1", "t2"], "go\r")
        expect(inputs).toEqual([{ termId: "t2", data: "go\r" }])
        expect(toasts()).toHaveLength(1)
        expect(toasts()[0]).toMatch(/not sent/i)
        expect(toasts()[0]).toContain("one")
        expect(toasts()[0]).not.toContain("two")
    })

    it("broadcast with nothing pasting is unchanged: no toast", () => {
        useStore.getState().broadcast(["t1", "t2"], "go\r")
        expect(inputs.map((i) => i.termId)).toEqual(["t1", "t2"])
        expect(toasts()).toEqual([])
    })

    it("pasting state is per pane and clears", () => {
        setPasting("t1", true)
        expect(isPasting("t1")).toBe(true)
        expect(isPasting("t2")).toBe(false)
        setPasting("t1", false)
        expect(isPasting("t1")).toBe(false)
    })
})
