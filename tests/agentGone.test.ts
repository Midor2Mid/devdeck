import { describe, it, expect } from "vitest"
import { forgetGone, pruneGone, recordGone } from "../src/renderer/src/agentGone"
import { resolveTileState, sessionVerdict, wantKind, type TileStateInput } from "../src/renderer/src/tileState"

const NOW = 1_700_000_000_000

/** The session the refusal left behind: a live shell, silent, reading as a hand-back. */
function input(over: Partial<TileStateInput> = {}): TileStateInput {
    return {
        status: "waiting",
        prompt: null,
        exitCode: undefined,
        lastAt: NOW - 60_000,
        changedCount: 0,
        awaited: false,
        alive: true,
        held: undefined,
        ...over
    }
}

describe("the agent-gone record", () => {
    it("records a refused decision and leaves the map alone when it is already there", () => {
        const m = recordGone({}, "t1", "d1")
        expect(m).toEqual({ t1: "d1" })
        expect(recordGone(m, "t1", "d1")).toBe(m)
    })

    it("forgets a pane, and is a no-op for one it never held", () => {
        const m = { t1: "d1" }
        expect(forgetGone(m, "t1")).toEqual({})
        expect(forgetGone(m, "t2")).toBe(m)
    })

    it("ends when the pane holds a different decision: an agent is asking again", () => {
        const m = { t1: "d1", t2: "d2" }
        expect(pruneGone(m, { t1: { id: "d9" } })).toEqual({ t2: "d2" })
    })

    it("survives the refused decision being re-published, and a snapshot without the pane", () => {
        const m = { t1: "d1" }
        expect(pruneGone(m, { t1: { id: "d1" } })).toBe(m)
        expect(pruneGone(m, {})).toBe(m)
    })

    // The Browser's refusal keys the record by the decision on screen, so the
    // stale prompt re-published does not end it; "" only when there was none,
    // and main retired any decision on "gone", so a later one is a new prompt.
    it("a Browser refusal over a stale prompt keeps the record while that prompt is re-published", () => {
        const withPrompt = recordGone({}, "t1", "d1")
        expect(pruneGone(withPrompt, { t1: { id: "d1" } })).toBe(withPrompt)
        const none = recordGone({}, "t1", "")
        expect(pruneGone(none, { t1: { id: "d7" } })).toEqual({})
    })
})

describe("a session whose agent main reported gone", () => {
    it("reads AGENT EXITED in the quiet exit form, with no Reply", () => {
        const s = resolveTileState(input({ agentGone: true }), NOW)
        expect(s.kind).toBe("exited")
        expect(s.chip).toBe("AGENT EXITED")
        expect(s.mark).toBe("□")
        expect(s.tone).toBe("quiet")
        expect(s.actions).not.toContain("reply")
    })

    it("does not relay a question still on screen from the dead agent", () => {
        const prompt = { kind: "menu" as const, question: "Edit store.ts?", approve: "1", deny: "\x1b" }
        expect(resolveTileState(input({ agentGone: true, prompt, status: "attention" }), NOW).chip).toBe(
            "AGENT EXITED"
        )
    })

    it("still offers Review when it left changes behind", () => {
        expect(resolveTileState(input({ agentGone: true, changedCount: 2 }), NOW).actions).toEqual(["review"])
    })

    it("wants nothing and counts as not running, so the strip and the deck drop it", () => {
        const i = input({ agentGone: true })
        expect(wantKind(i, NOW)).toBeNull()
        expect(sessionVerdict(i, NOW)).toBe("not-running")
        // Without the record the same facts read as a hand-back - the defect.
        expect(wantKind(input(), NOW)).toBe("waiting")
    })

    it("yields to a recorded exit of the whole process", () => {
        expect(resolveTileState(input({ agentGone: true, exitCode: 1 }), NOW).chip).toBe("EXITED 1")
    })
})
