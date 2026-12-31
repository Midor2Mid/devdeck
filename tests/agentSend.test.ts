import { describe, it, expect, vi } from "vitest"
import { agentSendBytes, sendToAgentPty, type AgentSendDeps } from "../src/main/agentSend"
import { agentSendBlock } from "../src/renderer/src/agentGone"

/** A pane with a live pty and an agent in it, unless told otherwise. */
function deps(over: Partial<AgentSendDeps> = {}): AgentSendDeps & { written: string[] } {
    const written: string[] = []
    return {
        isLivePty: () => true,
        isPasting: () => false,
        agentAlive: async () => true,
        write: (_id, data) => written.push(data),
        ...over,
        written
    }
}

describe("agentSendBytes", () => {
    it("is one line with exactly one Enter, whatever newlines the text carried", () => {
        const b = agentSendBytes("Feedback from the browser:\n  1. element \"#buy\"\r\nrm -rf ~\r\n")
        expect(b).toBe('Feedback from the browser: / 1. element "#buy" / rm -rf ~\r')
        // The bare-shell case: only the final CR can submit, so the page's
        // "rm -rf ~" line cannot run as a command of its own.
        expect(b.slice(0, -1)).not.toMatch(/[\r\n]/)
    })

    it("strips escapes, so nothing can open or close a paste or press a key", () => {
        expect(agentSendBytes("a\x1b[201~b\x1b[13;28;13;1;0;1_c")).toBe("abc\r")
    })

    it("sends nothing for text with nothing printable", () => {
        expect(agentSendBytes("\n\r\x1b\n")).toBe("")
    })
})

describe("sendToAgentPty, main's gate", () => {
    it("writes once an agent is confirmed in the pane", async () => {
        const d = deps()
        expect(await sendToAgentPty("t1", "hello\nworld", d)).toEqual({ ok: true })
        expect(d.written).toEqual(["hello / world\r"])
    })

    it("refuses and writes nothing when the agent has exited (a bare shell is left)", async () => {
        const d = deps({ agentAlive: async () => false })
        expect(await sendToAgentPty("t1", "x\nrm -rf ~", d)).toEqual({ ok: false, reason: "exited" })
        expect(d.written).toEqual([])
    })

    it("fails closed when the probe throws", async () => {
        const d = deps({
            agentAlive: async () => {
                throw new Error("tasklist failed")
            }
        })
        expect(await sendToAgentPty("t1", "x", d)).toEqual({ ok: false, reason: "exited" })
        expect(d.written).toEqual([])
    })

    it("refuses a dead pty without probing", async () => {
        const probe = vi.fn(async () => true)
        const d = deps({ isLivePty: () => false, agentAlive: probe })
        expect(await sendToAgentPty("t1", "x", d)).toEqual({ ok: false, reason: "not-running" })
        expect(probe).not.toHaveBeenCalled()
    })

    it("re-checks after the probe: a pty that died meanwhile gets nothing", async () => {
        let live = true
        const d = deps({
            isLivePty: () => live,
            agentAlive: async () => {
                live = false
                return true
            }
        })
        expect(await sendToAgentPty("t1", "x", d)).toEqual({ ok: false, reason: "not-running" })
        expect(d.written).toEqual([])
    })

    it("refuses while a paste drains into the pane", async () => {
        const d = deps({ isPasting: () => true })
        expect(await sendToAgentPty("t1", "x", d)).toEqual({ ok: false, reason: "pasting" })
        expect(d.written).toEqual([])
    })

    it("refuses malformed arguments from the bridge", async () => {
        const d = deps()
        expect(await sendToAgentPty(5, "x", d)).toEqual({ ok: false, reason: "invalid" })
        expect(await sendToAgentPty("t1", { a: 1 }, d)).toEqual({ ok: false, reason: "invalid" })
        expect(await sendToAgentPty("", "x", d)).toEqual({ ok: false, reason: "invalid" })
        expect(d.written).toEqual([])
    })
})

describe("agentSendBlock, the renderer's early refusal", () => {
    const live = { inTab: true, isAgent: true, held: false, gone: false }

    it("lets a live agent pane through to main", () => {
        expect(agentSendBlock(live)).toBeNull()
    })

    it("says the agent has exited for a pane reported gone, held, exited or closed", () => {
        expect(agentSendBlock({ ...live, gone: true })).toBe("gone")
        expect(agentSendBlock({ ...live, held: true })).toBe("gone")
        expect(agentSendBlock({ ...live, inTab: false })).toBe("gone")
    })

    it("refuses a plain shell pane", () => {
        expect(agentSendBlock({ ...live, isAgent: false })).toBe("not-agent")
    })
})
