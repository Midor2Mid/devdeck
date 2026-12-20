import { describe, it, expect, vi, beforeEach } from "vitest"
import { mkdirSync, writeFileSync } from "fs"
import { join } from "path"
import { encodeProjectDir } from "../src/shared/paths"
import { lastModelSince, shortModel, MODEL_ID_RE } from "../src/shared/observedModel"

// observedModel reads ~/.claude; point it at a scratch home, never the real one.
const fakeHome = await vi.hoisted(async () => {
    const fs = await import("fs")
    const os = await import("os")
    const path = await import("path")
    return fs.mkdtempSync(path.join(os.tmpdir(), "devdeck-observed-"))
})
vi.mock("os", async (orig) => ({ ...(await orig<typeof import("os")>()), homedir: () => fakeHome }))

// The binding and the spawn clock are main's own state; stand them in directly.
const state = vi.hoisted(() => ({
    sessions: {} as Record<string, { cliSessionId: string; cwd: string; agentId: string; updatedAt: number }>,
    spawned: {} as Record<string, number>,
    live: [] as Array<{ id: string; cwd: string }>
}))
vi.mock("../src/main/agentSessions", () => ({ get: (id: string) => state.sessions[id] }))
vi.mock("../src/main/pty", () => ({
    spawnedAt: (id: string) => state.spawned[id],
    liveSessions: () => state.live
}))

import { observedModel } from "../src/main/observedModel"

const T0 = Date.parse("2026-12-20T10:00:00.000Z")
const at = (ms: number): string => new Date(T0 + ms).toISOString()
const assistant = (ms: number, model: string): string =>
    JSON.stringify({ type: "assistant", timestamp: at(ms), message: { model, usage: { output_tokens: 1 } } })
const user = (ms: number): string => JSON.stringify({ type: "user", timestamp: at(ms), message: { content: "hi" } })

describe("lastModelSince", () => {
    it("returns the newest assistant row's model, so a /model switch wins", () => {
        const text = [assistant(1000, "claude-sonnet-4-6"), user(2000), assistant(3000, "claude-opus-4-8")].join("\n")
        expect(lastModelSince(text, T0)).toBe("claude-opus-4-8")
    })

    it("refuses rows from before this process started - the previous run's model is not this one's", () => {
        const text = [assistant(-5000, "claude-opus-4-8"), user(1000)].join("\n")
        expect(lastModelSince(text, T0)).toBeNull()
    })

    it("skips synthetic rows, which no model answered", () => {
        const text = [assistant(1000, "claude-sonnet-4-6"), assistant(2000, "<synthetic>")].join("\n")
        expect(lastModelSince(text, T0)).toBe("claude-sonnet-4-6")
    })

    it("skips untimed, corrupt and non-assistant rows", () => {
        const text = [
            assistant(1000, "claude-haiku-4-5"),
            JSON.stringify({ type: "assistant", message: { model: "claude-opus-4-8" } }),
            '{"type":"assistant","timestamp":"' + at(3000) + '","message":{"model":"cut',
            JSON.stringify({ type: "user", timestamp: at(4000), message: { model: "claude-opus-4-8" } })
        ].join("\n")
        expect(lastModelSince(text, T0)).toBe("claude-haiku-4-5")
    })

    it("refuses an id that is not shaped like a model id", () => {
        const text = assistant(1000, "opus <script>")
        expect(lastModelSince(text, T0)).toBeNull()
    })

    it("is null for an empty tail", () => {
        expect(lastModelSince("", T0)).toBeNull()
    })
})

describe("MODEL_ID_RE", () => {
    it("accepts the shapes Claude Code takes", () => {
        for (const id of ["opus", "sonnet[1m]", "claude-opus-4-8", "us.anthropic.claude-x-v1:0", "claude-x@20250101"]) {
            expect(MODEL_ID_RE.test(id)).toBe(true)
        }
    })
    it("refuses leading dashes, spaces and over-long values", () => {
        for (const id of ["-opus", "opus 4", "", "a".repeat(101)]) expect(MODEL_ID_RE.test(id)).toBe(false)
    })
})

describe("shortModel", () => {
    it("drops the claude- prefix and a date stamp", () => {
        expect(shortModel("claude-opus-4-8")).toBe("opus-4-8")
        expect(shortModel("claude-haiku-4-5-20251001")).toBe("haiku-4-5")
    })
    it("leaves anything else as written", () => {
        expect(shortModel("gpt-5")).toBe("gpt-5")
    })
})

describe("observedModel", () => {
    const cwd = "D:\\work\\app"
    const sid = "11111111-2222-3333-4444-555555555555"
    beforeEach(() => {
        state.sessions = {}
        state.spawned = {}
        state.live = []
        const dir = join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, sid + ".jsonl"), [user(500), assistant(1000, "claude-opus-4-8")].join("\n") + "\n")
    })

    it("reads the hook-bound transcript since the pane's process started", () => {
        state.sessions.t1 = { cliSessionId: sid, cwd, agentId: "claude", updatedAt: T0 }
        state.spawned.t1 = T0
        expect(observedModel("t1", undefined, false)).toEqual({ model: "claude-opus-4-8", spawnedAt: T0 })
    })

    it("falls back to the conversation this run resumed the pane into, at the pty's own cwd", () => {
        state.spawned.t1 = T0
        state.live = [{ id: "t1", cwd }]
        expect(observedModel("t1", sid, false).model).toBe("claude-opus-4-8")
    })

    it("says signals are off when nothing names the transcript and the listener is down", () => {
        state.spawned.t1 = T0
        expect(observedModel("t1", undefined, false)).toEqual({ model: null, spawnedAt: T0, unbound: "signals-off" })
    })

    it("says pending, not signals-off, when the listener is up but the pane has not reported", () => {
        state.spawned.t1 = T0
        expect(observedModel("t1", undefined, true).unbound).toBe("pending")
    })

    it("is null for a pane with no process this run", () => {
        state.sessions.t1 = { cliSessionId: sid, cwd, agentId: "claude", updatedAt: T0 }
        expect(observedModel("t1", undefined, true)).toEqual({ model: null, spawnedAt: null })
    })

    it("is null, bound, when the process started after the last answer", () => {
        state.sessions.t1 = { cliSessionId: sid, cwd, agentId: "claude", updatedAt: T0 }
        state.spawned.t1 = T0 + 60_000
        expect(observedModel("t1", undefined, true)).toEqual({ model: null, spawnedAt: T0 + 60_000 })
    })

    it("never follows a session id shaped like a path, from the binding or the hint", () => {
        state.sessions.t1 = { cliSessionId: "../../secret", cwd, agentId: "claude", updatedAt: T0 }
        state.spawned.t1 = T0
        state.live = [{ id: "t1", cwd }]
        expect(observedModel("t1", "../../secret", true).model).toBeNull()
    })
})
