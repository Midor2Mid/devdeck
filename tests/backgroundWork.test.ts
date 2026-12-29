import { describe, it, expect } from "vitest"
import { parseHook, type BackgroundWork, type DeclaredSignal, type HookFact } from "../src/shared/attention"
import {
    applyDeclared,
    applyFact,
    backgroundLine,
    cardProgress,
    helpersPending,
    releaseHelpers
} from "../src/renderer/src/hookProgress"
import { WaitingNotices, waitingText } from "../src/renderer/src/waitingNotice"

// What a Claude Code `Stop` says is still running, from the wire to the words.
// Payload shapes copied from hooks captured off the real CLI (2.1.358).

const sub = (id: string): object => ({ id, type: "subagent", status: "running", description: "x", agent_type: "Explore" })
const shell = (id: string): object => ({ id, type: "shell", status: "running", description: "x", command: "npm test" })

const backgroundOf = (background_tasks: unknown): BackgroundWork | undefined => {
    const r = parseHook({ hook_event_name: "Stop", session_id: "s", background_tasks })
    if (r.kind !== "signal") throw new Error("a Stop must be a signal")
    return r.hook.background
}

const stop = (background?: Partial<BackgroundWork>): DeclaredSignal => ({
    termId: "t1",
    state: "waiting",
    matchedBy: "session-token",
    at: 1000,
    event: "Stop",
    ...(background ? { background: { helpers: [], commands: [], others: [], ...background } } : {})
})
const prompt: DeclaredSignal = { termId: "t1", state: "working", matchedBy: "session-token", at: 1, event: "UserPromptSubmit" }
const ended = (subagentId: string): HookFact => ({ termId: "t1", kind: "subagent-stop", matchedBy: "session-token", at: 2, subagentId })
const began = (subagentId: string): HookFact => ({ ...ended(subagentId), kind: "subagent-start" })

describe("reading background_tasks off a Stop", () => {
    it("separates helpers, commands and everything else", () => {
        expect(backgroundOf([sub("a1"), shell("b1"), { id: "w1", type: "workflow" }, { id: "m1", type: "monitor" }])).toEqual({
            helpers: ["a1", "w1"],
            commands: ["b1"],
            others: ["m1"]
        })
    })

    it("tells 'nothing running' from 'this CLI does not say'", () => {
        expect(backgroundOf([])).toEqual({ helpers: [], commands: [], others: [] })
        expect(backgroundOf(undefined)).toBeUndefined()
        expect(backgroundOf("junk")).toBeUndefined()
    })

    it("skips malformed and finished entries, and still counts one with a bad id", () => {
        expect(backgroundOf([null, 7, { ...sub("done"), status: "completed" }, { ...shell("x"), id: "bad id\n" }])).toEqual({
            helpers: [],
            commands: ["#3"],
            others: []
        })
    })

    it("caps a flood", () => {
        const many = Array.from({ length: 500 }, (_, i) => sub("a" + i))
        expect(backgroundOf(many)!.helpers).toHaveLength(64)
    })

    it("reads it off a Stop only", () => {
        const r = parseHook({ hook_event_name: "UserPromptSubmit", background_tasks: [sub("a1")] })
        expect(r.kind === "signal" && r.hook.background).toBeFalsy()
    })
})

describe("folding it into the pane's record", () => {
    it("a Stop with helpers running is not an ending", () => {
        const h = applyDeclared(undefined, stop({ helpers: ["a1"] }), 1)
        expect(helpersPending(h)).toBe(true)
        expect(h.stops).toBe(0)
        expect(h.last?.state).toBe("working")
    })

    it("a Stop with only a command running is an ending", () => {
        const h = applyDeclared(undefined, stop({ commands: ["b1"] }), 1)
        expect(helpersPending(h)).toBe(false)
        expect(h.stops).toBe(1)
        expect(h.last?.state).toBe("waiting")
    })

    it("a new turn clears it", () => {
        const h = applyDeclared(applyDeclared(undefined, stop({ helpers: ["a1"], commands: ["b1"] }), 1), prompt, 1)
        expect(helpersPending(h)).toBe(false)
        expect(backgroundLine(h)).toBeNull()
    })

    it("stays pending after the last helper ends, until the agent picks up its result", () => {
        let h = applyDeclared(undefined, stop({ helpers: ["a1", "a2"] }), 1)
        h = applyFact(h, ended("a1"), 1)
        expect(backgroundLine(h)).toBe("still working: 1 helper running")
        h = applyFact(h, ended("a2"), 1)
        expect(helpersPending(h)).toBe(true)
        expect(backgroundLine(h)).toBe("still working: helpers just finished")
    })

    it("a helper that ended before a Stop that still lists it is not waited on", () => {
        // Real payloads do this: SubagentStop's own snapshot lists itself as running.
        const h = applyDeclared(applyFact(undefined, ended("a1"), 1), stop({ helpers: ["a1"] }), 1)
        expect(backgroundLine(h)).toBe("still working: helpers just finished")
    })

    it("a resumed helper counts again", () => {
        let h = applyFact(applyFact(undefined, ended("a1"), 1), began("a1"), 1)
        h = applyDeclared(h, stop({ helpers: ["a1"] }), 1)
        expect(backgroundLine(h)).toBe("still working: 1 helper running")
    })

    it("a Stop's list heals a count left high by a lost SubagentStop", () => {
        let h = applyFact(applyFact(undefined, began("lost"), 1), began("a1"), 1)
        h = applyDeclared(h, stop({ helpers: ["a1"] }), 1)
        expect(h.subagents).toEqual(["a1"])
        expect(applyDeclared(h, stop({}), 1).subagents).toEqual([])
    })

    it("a Stop from a CLI that does not report it changes no count", () => {
        const h = applyDeclared(applyFact(undefined, began("a1"), 1), stop(), 1)
        expect(h.subagents).toEqual(["a1"])
        expect(h.stops).toBe(1)
    })

    it("another hand-back notice does not end it", () => {
        let h = applyDeclared(undefined, stop({ helpers: ["a1"] }), 1)
        h = applyDeclared(h, { ...stop(), event: "Notification" }, 1)
        expect(helpersPending(h)).toBe(true)
        expect(h.last?.state).toBe("working")
    })

    it("releasing gives up on the helpers and keeps the commands", () => {
        const h = releaseHelpers(applyDeclared(undefined, stop({ helpers: ["a1"], commands: ["b1"] }), 1))
        expect(helpersPending(h)).toBe(false)
        expect(h.subagents).toEqual([])
        expect(backgroundLine(h)).toBe("1 command running")
    })
})

describe("the words", () => {
    const line = (b: Partial<BackgroundWork>): string | null => backgroundLine(applyDeclared(undefined, stop(b), 1))
    it("says what is running and nothing when nothing is", () => {
        expect(line({})).toBeNull()
        expect(backgroundLine(undefined)).toBeNull()
        expect(line({ helpers: ["a", "b"] })).toBe("still working: 2 helpers running")
        expect(line({ commands: ["b"] })).toBe("1 command running")
        expect(line({ helpers: ["a"], commands: ["b", "c"] })).toBe("still working: 1 helper, 2 commands running")
        expect(line({ others: ["m"] })).toBe("1 background task running")
    })
    it("on the Board's card", () => {
        const of = (b: Partial<BackgroundWork>): string | undefined =>
            cardProgress(applyDeclared(undefined, stop(b), 1), "working", false)?.text
        expect(of({ helpers: ["a", "b"] })).toBe("Agent says it's working · 2 helpers running")
        expect(of({ commands: ["b"] })).toBe("Agent says it's done · 1 command running")
    })
    it("in the desktop notification", () => {
        expect(waitingText("claude", 0)).toBe("claude finished and is waiting for you")
        expect(waitingText("claude", 1)).toBe("claude ended its turn - 1 task still running")
        expect(waitingText("claude", 2)).toBe("claude ended its turn - 2 tasks still running")
    })
})

describe("one notification at the real finish", () => {
    const at = (n: WaitingNotices, running: string[]): boolean => n.shouldNotify("t1", true, false, running)

    it("speaks again when what it was waiting on ends", () => {
        const n = new WaitingNotices()
        expect(at(n, ["test"])).toBe(true)
        expect(at(n, [])).toBe(true)
        // That was the finish: nothing more this absence.
        expect(at(n, ["other"])).toBe(false)
        expect(at(n, [])).toBe(false)
    })

    it("a dev server that never ends does not repeat it, nor hide a test run that did", () => {
        const n = new WaitingNotices()
        expect(at(n, ["dev"])).toBe(true)
        expect(at(n, ["dev"])).toBe(false)
        expect(at(n, ["dev", "test"])).toBe(false)
        expect(at(n, ["dev"])).toBe(true)
    })

    it("a chain of commands speaks at its start and its end, not at each link", () => {
        const n = new WaitingNotices()
        expect([at(n, ["a"]), at(n, ["b"]), at(n, ["c"]), at(n, [])]).toEqual([true, false, false, true])
    })
})
