import { describe, it, expect } from "vitest"
import {
    applyDeclared,
    applyFact,
    cardProgress,
    stepFinished,
    proven,
    HOOKED_QUIET_FALLBACK_MS,
    type HookedPane
} from "../src/renderer/src/hookProgress"
import type { DeclaredSignal, HookFact } from "../src/shared/attention"

const sig = (over: Partial<DeclaredSignal> = {}): DeclaredSignal => ({
    termId: "t1",
    state: "working",
    matchedBy: "session-token",
    at: 1000,
    event: "UserPromptSubmit",
    ...over
})

const fact = (over: Partial<HookFact> = {}): HookFact => ({
    termId: "t1",
    kind: "subagent-start",
    matchedBy: "session-token",
    at: 1000,
    ...over
})

describe("folding declarations", () => {
    it("keeps the last state and counts Stops only", () => {
        let h = applyDeclared(undefined, sig(), 1)
        expect(h.stops).toBe(0)
        h = applyDeclared(h, sig({ state: "waiting", event: "Stop" }), 1)
        expect(h.stops).toBe(1)
        h = applyDeclared(h, sig({ state: "waiting", event: "Notification" }), 1)
        expect(h.stops).toBe(1)
        expect(h.last?.event).toBe("Notification")
    })
})

describe("folding sub-agent facts", () => {
    it("counts starts and stops by id, and dedupes a hook wired twice", () => {
        let h = applyFact(undefined, fact({ subagentId: "a" }), 1)
        h = applyFact(h, fact({ subagentId: "a" }), 1)
        h = applyFact(h, fact({ subagentId: "b" }), 1)
        expect(h.subagents).toEqual(["a", "b"])
        h = applyFact(h, fact({ kind: "subagent-stop", subagentId: "a" }), 1)
        expect(h.subagents).toEqual(["b"])
        // A stop for an id never started changes nothing.
        h = applyFact(h, fact({ kind: "subagent-stop", subagentId: "zzz" }), 1)
        expect(h.subagents).toEqual(["b"])
    })

    it("pairs id-less starts and stops", () => {
        let h = applyFact(undefined, fact(), 1)
        h = applyFact(h, fact({ at: 2000 }), 1)
        expect(h.subagents).toHaveLength(2)
        h = applyFact(h, fact({ kind: "subagent-stop" }), 1)
        h = applyFact(h, fact({ kind: "subagent-stop" }), 1)
        expect(h.subagents).toHaveLength(0)
        h = applyFact(h, fact({ kind: "subagent-stop" }), 1)
        expect(h.subagents).toHaveLength(0)
    })

    it("treats a session start as proof of hooking, and a fresh run", () => {
        const first = applyFact(undefined, fact({ kind: "session-start" }), 1)
        expect(first).toEqual({ epoch: 1, stops: 0, subagents: [] })
        const withOne = applyFact(first, fact({ subagentId: "a" }), 1)
        expect(applyFact(withOne, fact({ kind: "session-start" }), 1).subagents).toEqual([])
    })
})

describe("what a card says", () => {
    const hooked = (over: Partial<HookedPane> = {}): HookedPane => ({ epoch: 1, stops: 0, subagents: [], ...over })

    it("says nothing for a pane that is not hooked", () => {
        expect(cardProgress(undefined, "working", false)).toBeNull()
    })

    it("names each declared state in the agent's voice", () => {
        expect(cardProgress(hooked({ last: sig() }), "working", false)?.text).toBe("Agent says it's working")
        expect(cardProgress(hooked({ last: sig({ state: "attention", event: "Notification" }) }), "attention", false)?.text).toBe(
            "Agent says it's waiting on you"
        )
        expect(cardProgress(hooked({ last: sig({ state: "waiting", event: "Stop" }) }), "waiting", false)?.text).toBe(
            "Agent says it's done"
        )
    })

    it("keeps saying 'working' through a quiet spell the terminal reads as waiting", () => {
        // The point of the feature: a silent test run is not an ending.
        expect(cardProgress(hooked({ last: sig() }), "waiting", false)?.text).toBe("Agent says it's working")
    })

    it("adds the running sub-agents", () => {
        const p = cardProgress(hooked({ last: sig(), subagents: ["a", "b"] }), "working", false)
        expect(p?.text).toBe("Agent says it's working · 2 sub-agents running")
        expect(cardProgress(hooked({ subagents: ["a"] }), "working", false)?.text).toBe("1 sub-agent running")
    })

    it("never shows a guess as declared: an act since the statement withdraws it", () => {
        expect(cardProgress(hooked({ last: sig({ state: "attention" }) }), "working", true)).toBeNull()
        // The sub-agent tally is still a tally of statements.
        expect(cardProgress(hooked({ last: sig(), subagents: ["a"] }), "working", true)?.text).toBe("1 sub-agent running")
    })

    it("yields to a dead process", () => {
        expect(cardProgress(hooked({ last: sig(), subagents: ["a"] }), "not-running", false)).toBeNull()
    })

    it("refuses an unattributed record", () => {
        expect(cardProgress(hooked({ last: sig({ matchedBy: "none" }) }), "working", false)).toBeNull()
    })

    it("carries the provenance in the tip", () => {
        const p = cardProgress(hooked({ last: sig({ state: "waiting", event: "Stop" }) }), "waiting", false)
        expect(p?.tip).toContain("The agent stated this itself")
        expect(p?.tip).toContain("Stop")
    })
})

describe("when a pipeline step is finished", () => {
    const base = { stopsNow: 0, stopsBefore: 0, status: "waiting", sawWork: true, elapsed: 10_000, quietMs: 10_000 }

    it("hooked: waits for a Stop after the prompt, whatever the quiet says", () => {
        expect(stepFinished({ ...base, hooked: true })).toBe(false)
        expect(stepFinished({ ...base, hooked: true, stopsNow: 3, stopsBefore: 3 })).toBe(false)
        expect(stepFinished({ ...base, hooked: true, stopsNow: 4, stopsBefore: 3 })).toBe(true)
        // A Stop finishes it even while the terminal still reads working.
        expect(stepFinished({ ...base, hooked: true, stopsNow: 1, status: "working" })).toBe(true)
    })

    it("hooked: never hangs - a long unbroken quiet ends it with no Stop", () => {
        expect(stepFinished({ ...base, hooked: true, quietMs: HOOKED_QUIET_FALLBACK_MS - 1 })).toBe(false)
        expect(stepFinished({ ...base, hooked: true, quietMs: HOOKED_QUIET_FALLBACK_MS })).toBe(true)
        // Quiet only counts while it reads waiting.
        expect(stepFinished({ ...base, hooked: true, status: "working", quietMs: HOOKED_QUIET_FALLBACK_MS })).toBe(false)
    })

    it("un-hooked: the quiet heuristic, unchanged", () => {
        expect(stepFinished({ ...base, hooked: false })).toBe(true)
        expect(stepFinished({ ...base, hooked: false, status: "working" })).toBe(false)
        expect(stepFinished({ ...base, hooked: false, sawWork: false, elapsed: 3000 })).toBe(false)
        expect(stepFinished({ ...base, hooked: false, sawWork: false, elapsed: 4500 })).toBe(true)
        expect(stepFinished({ ...base, hooked: false, elapsed: 1000 })).toBe(false)
    })
})

describe("which hooks count", () => {
    it("only a hook proven by the pane's own credential", () => {
        expect(proven("session-token")).toBe(true)
        for (const m of ["session-env", "cli-session", "cwd", "none"] as const) expect(proven(m)).toBe(false)
    })

    it("starts afresh when the listener run changes", () => {
        const old = applyDeclared(undefined, sig({ state: "waiting", event: "Stop" }), 1)
        expect(old.stops).toBe(1)
        const next = applyDeclared(old, sig(), 2)
        expect(next).toMatchObject({ epoch: 2, stops: 0 })
        const f = applyFact({ ...old, subagents: ["a"] }, fact({ subagentId: "b" }), 2)
        expect(f.subagents).toEqual(["b"])
    })
})
