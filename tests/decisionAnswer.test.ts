import { describe, it, expect, beforeEach, vi } from "vitest"

// The desktop's Approve / Deny goes through main's decision gate: the keys are
// written only for the session's live decision, unchanged since it was shown.
let tail = ""
let pasting = false
let live = true
const writes: { id: string; data: string }[] = []
vi.mock("../src/main/pty", () => ({
    getTail: (): string => tail,
    tailDigest: (): string => "hash:" + tail,
    tailWindow: (): { text: string; end: number } => ({ text: tail, end: tail.length }),
    isPasting: (): boolean => pasting,
    isLivePty: (): boolean => live,
    writePty: (id: string, data: string): void => {
        writes.push({ id, data })
    }
}))

const { refreshDecision, answerDecision, forgetDecisions } = await import("../src/main/decisions")

const MENU = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)"].join("\n")

describe("answerDecision", () => {
    beforeEach(() => {
        tail = MENU
        pasting = false
        live = true
        writes.length = 0
        forgetDecisions("t1")
        forgetDecisions("t2")
    })

    it("writes main's copy of the keys for the live decision, once", () => {
        const d = refreshDecision("t1", "waiting", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        expect(writes).toEqual([{ id: "t1", data: "1" }])
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "consumed" })
        expect(writes).toHaveLength(1)
    })

    it("refuses when the screen moved on after the button was drawn", () => {
        const d = refreshDecision("t1", "waiting", true)!
        tail = MENU + "\nAllow running rm -rf build? (y/n)"
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "moved-on" })
        expect(writes).toEqual([])
    })

    it("refuses a decision that belongs to another session", () => {
        const d = refreshDecision("t2", "waiting", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "wrong-session" })
        expect(writes).toEqual([])
    })

    it("refuses an id main never minted, and keys that are not an offered answer", () => {
        expect(answerDecision("t1", "nope", "1")).toEqual({ ok: false, reason: "unknown" })
        const d = refreshDecision("t1", "waiting", true)!
        expect(answerDecision("t1", d.id, "rm -rf /\r")).toEqual({ ok: false, reason: "not-an-option" })
        expect(writes).toEqual([])
    })

    it("refuses a session whose process exited, without spending the decision", () => {
        const d = refreshDecision("t1", "waiting", true)!
        live = false
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "not-running" })
        expect(writes).toEqual([])
        live = true
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })

    it("refuses while a paste drains, without spending the decision", () => {
        const d = refreshDecision("t1", "waiting", true)!
        pasting = true
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "pasting" })
        pasting = false
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })
})
