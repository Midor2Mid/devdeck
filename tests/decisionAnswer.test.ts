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

// The agent-liveness probe forks node-pty's console helper and runs tasklist;
// here it answers whatever the test says.
let alive: boolean | "unknown" = true
vi.mock("../src/main/agentAlive", () => ({
    agentAlive: async (): Promise<"alive" | "gone" | "unknown"> => (alive === "unknown" ? "unknown" : alive ? "alive" : "gone")
}))

const { refreshDecision, answerDecision, forgetDecisions } = await import("../src/main/decisions")

const MENU = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)"].join("\n")

describe("answerDecision", () => {
    beforeEach(() => {
        tail = MENU
        pasting = false
        live = true
        alive = true
        writes.length = 0
        forgetDecisions("t1")
        forgetDecisions("t2")
    })

    it("writes main's copy of the keys for the live decision, once", async () => {
        const d = refreshDecision("t1", "waiting", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        expect(writes).toEqual([{ id: "t1", data: "1" }])
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "consumed" })
        expect(writes).toHaveLength(1)
    })

    it("refuses when the screen moved on after the button was drawn", async () => {
        const d = refreshDecision("t1", "waiting", true)!
        tail = MENU + "\nAllow running rm -rf build? (y/n)"
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "moved-on" })
        expect(writes).toEqual([])
    })

    it("refuses a decision that belongs to another session", async () => {
        const d = refreshDecision("t2", "waiting", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "wrong-session" })
        expect(writes).toEqual([])
    })

    it("refuses an id main never minted, and keys that are not an offered answer", async () => {
        expect(await answerDecision("t1", "nope", "1")).toEqual({ ok: false, reason: "unknown" })
        const d = refreshDecision("t1", "waiting", true)!
        expect(await answerDecision("t1", d.id, "rm -rf /\r")).toEqual({ ok: false, reason: "not-an-option" })
        expect(writes).toEqual([])
    })

    it("refuses a session whose process exited, without spending the decision", async () => {
        const d = refreshDecision("t1", "waiting", true)!
        live = false
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "not-running" })
        expect(writes).toEqual([])
        live = true
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })

    it("refuses once the agent process has exited, writes nothing, and the card does not come back", async () => {
        // The pty is still live (it is the shell the agent ran in) and the
        // screen still shows the prompt, so every other check passes.
        const d = refreshDecision("t1", "waiting", true)!
        alive = false
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "exited" })
        expect(writes).toEqual([])
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "exited" })
        expect(writes).toEqual([])
    })

    it("a y/n prompt left by an exited agent types nothing into the shell", async () => {
        tail = "Overwrite build/? (y/n)"
        const d = refreshDecision("t1", "attention", true)!
        expect(d.options[0].send).toMatch(/^y/)
        alive = false
        expect(await answerDecision("t1", d.id, d.options[0].send)).toEqual({ ok: false, reason: "exited" })
        expect(writes).toEqual([])
    })

    it("refuses as unverified when the probe cannot tell, and does not retire the card", async () => {
        const d = refreshDecision("t1", "waiting", true)!
        alive = "unknown"
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "unverified" })
        expect(writes).toEqual([])
        // Still the live decision: a probe that can tell may answer it.
        expect(refreshDecision("t1", "waiting", true)?.id).toBe(d.id)
        alive = true
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })

    it("refuses while a paste drains, without spending the decision", async () => {
        const d = refreshDecision("t1", "waiting", true)!
        pasting = true
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: false, reason: "pasting" })
        pasting = false
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })
})
