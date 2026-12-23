import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createInstallGate, type AgentSession, type GateStatus } from "../src/main/installGate"
import type { DeclaredSignal } from "../src/shared/attention"

// "Install when agents are done" (round 7, item 1). The gate must install only
// on DECLARED evidence (a Stop hook), never on silence, and exactly once.

function sig(termId: string | null, event: string, state: DeclaredSignal["state"], at: number): DeclaredSignal {
    return { termId, event, state, at, matchedBy: "session-env" }
}

describe("installGate", () => {
    let sessions: AgentSession[]
    let installs: number
    let reports: GateStatus[]

    const make = () =>
        createInstallGate({
            liveAgentSessions: () => sessions,
            install: () => {
                installs++
            },
            report: (s) => reports.push(s),
            pollMs: 1000
        })

    beforeEach(() => {
        vi.useFakeTimers()
        sessions = []
        installs = 0
        reports = []
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it("installs at once when no agent is live", () => {
        const g = make()
        g.wait()
        expect(installs).toBe(1)
        expect(g.isWaiting()).toBe(false)
    })

    it("does not install on silence: an agent with no Stop blocks, however long", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.wait()
        vi.advanceTimersByTime(60 * 60 * 1000)
        expect(installs).toBe(0)
        expect(g.isWaiting()).toBe(true)
        expect(reports.length).toBeGreaterThan(1)
        expect(reports.every((r) => r.state === "waiting" && r.busy === 1)).toBe(true)
    })

    it("installs exactly once when the last busy agent declares Stop", () => {
        sessions = [
            { id: "t1", agentId: "claude", spawnedAt: 100 },
            { id: "t2", agentId: "claude", spawnedAt: 100 }
        ]
        const g = make()
        g.wait()
        g.noteSignal(sig("t1", "Stop", "waiting", 200))
        expect(installs).toBe(0)
        expect(reports.at(-1)).toEqual({ state: "waiting", busy: 1 })
        g.noteSignal(sig("t2", "Stop", "waiting", 210))
        expect(installs).toBe(1)
        // A later signal or tick must not install again.
        g.noteSignal(sig("t2", "Stop", "waiting", 220))
        vi.advanceTimersByTime(10_000)
        expect(installs).toBe(1)
        expect(reports.at(-1)).toEqual({ state: "installing" })
    })

    it("a prompt after Stop makes the agent busy again", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.noteSignal(sig("t1", "Stop", "waiting", 200))
        g.noteSignal(sig("t1", "UserPromptSubmit", "working", 300))
        expect(g.busy()).toEqual(["claude"])
        g.wait()
        expect(installs).toBe(0)
    })

    it("a Notification after Stop (idle prompt) keeps it done; one mid-turn keeps it busy", () => {
        sessions = [
            { id: "done", agentId: "a", spawnedAt: 100 },
            { id: "mid", agentId: "b", spawnedAt: 100 }
        ]
        const g = make()
        g.noteSignal(sig("done", "Stop", "waiting", 200))
        g.noteSignal(sig("done", "Notification", "attention", 260))
        g.noteSignal(sig("mid", "UserPromptSubmit", "working", 200))
        g.noteSignal(sig("mid", "Notification", "attention", 260))
        expect(g.busy()).toEqual(["b"])
    })

    it("a Stop from the pane's previous process does not vouch for a restarted one", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.noteSignal(sig("t1", "Stop", "waiting", 200))
        expect(g.busy()).toEqual([])
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 500 }]
        expect(g.busy()).toEqual(["claude"])
    })

    it("an unknown spawn time is never vouched for", () => {
        sessions = [{ id: "t1", agentId: "claude" }]
        const g = make()
        g.noteSignal(sig("t1", "Stop", "waiting", 200))
        expect(g.busy()).toEqual(["claude"])
    })

    it("ignores unmatched signals", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.noteSignal(sig(null, "Stop", "waiting", 200))
        expect(g.busy()).toEqual(["claude"])
    })

    it("installs on the poll tick once the busy pane exits", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.wait()
        expect(installs).toBe(0)
        sessions = []
        vi.advanceTimersByTime(1000)
        expect(installs).toBe(1)
    })

    it("cancel stops the wait and nothing installs afterwards", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.wait()
        g.cancel()
        expect(g.isWaiting()).toBe(false)
        expect(reports.at(-1)).toEqual({ state: "cancelled" })
        g.noteSignal(sig("t1", "Stop", "waiting", 200))
        sessions = []
        vi.advanceTimersByTime(10_000)
        expect(installs).toBe(0)
    })

    it("wait is idempotent: a second press does not start a second timer", () => {
        sessions = [{ id: "t1", agentId: "claude", spawnedAt: 100 }]
        const g = make()
        g.wait()
        g.wait()
        expect(vi.getTimerCount()).toBe(1)
    })
})
