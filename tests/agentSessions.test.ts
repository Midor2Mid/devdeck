import { describe, it, expect, beforeEach, vi } from "vitest"
import { join } from "path"
import { readFileSync, rmSync, writeFileSync } from "fs"

// Mock Electron the way tests/aikeys.test.ts does: a temp userData dir, so the
// store writes somewhere real and we can assert on the file.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mkdtempSync } = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tmpdir } = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { join: pjoin } = require("path")
    return { dir: mkdtempSync(pjoin(tmpdir(), "agentsessions-")) }
})
vi.mock("electron", () => ({ app: { getPath: () => h.dir } }))

import {
    record,
    get,
    all,
    forget,
    prune,
    MAX_ENTRIES,
    MAX_AGE_MS,
    __resetForTest,
    type AgentSessionEntry
} from "../src/main/agentSessions"

const file = (): string => join(h.dir, "agent-sessions.json")

describe("agentSessions", () => {
    // Both halves matter: __resetForTest clears the in-memory cache, and the file
    // has to go too, or one test's entries are the next test's starting state.
    beforeEach(() => {
        rmSync(file(), { force: true })
        __resetForTest()
    })

    it("remembers the conversation a pane was having, and survives a reload", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")

        expect(get("term-1")).toMatchObject({
            cliSessionId: "sess-abc",
            cwd: "D:/repos/app",
            agentId: "claude"
        })
        expect(JSON.parse(readFileSync(file(), "utf8"))["term-1"].cliSessionId).toBe("sess-abc")
    })

    it("keeps the entry after the pane is gone — that is the whole point", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        // No liveness check anywhere in this module: a dead pane's id is exactly
        // what a later launch needs.
        expect(get("term-1")?.cliSessionId).toBe("sess-abc")
    })

    it("overwrites when a pane starts a new conversation", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        record("term-1", "sess-xyz", "D:/repos/app", "claude")

        expect(get("term-1")?.cliSessionId).toBe("sess-xyz")
        expect(Object.keys(all())).toHaveLength(1)
    })

    it("does not rewrite the file when nothing changed", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude", 1000)
        const first = readFileSync(file(), "utf8")
        record("term-1", "sess-abc", "D:/repos/app", "claude", 9999)

        expect(readFileSync(file(), "utf8")).toBe(first)
    })

    it("forgets one pane on request", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        forget("term-1")

        expect(get("term-1")).toBeUndefined()
    })

    it("ignores a blank termId or session id rather than storing junk", () => {
        record("", "sess-abc", "D:/repos/app", "claude")
        record("term-2", "", "D:/repos/app", "claude")

        expect(all()).toEqual({})
    })

    it("refuses a malformed conversation id at the write site", () => {
        // The id becomes a `--resume` argument later, so only the CLI's own shape gets in.
        record("term-1", "a b", "D:/repos/app", "claude")
        record("term-2", "../x", "D:/repos/app", "claude")
        record("term-3", "", "D:/repos/app", "claude")
        record("term-4", "-x", "D:/repos/app", "claude")
        record("term-5", "--dangerously-skip-permissions", "D:/repos/app", "claude")

        expect(all()).toEqual({})
    })

    it("drops malformed entries from a hand-edited file and keeps the good ones", () => {
        const good = { cliSessionId: "sess-ok", cwd: "D:/repos/app", agentId: "claude", updatedAt: 5 }
        writeFileSync(
            file(),
            JSON.stringify({
                good,
                badId: { ...good, cliSessionId: 123 },
                spaced: { ...good, cliSessionId: "a b" },
                noCwd: { cliSessionId: "sess-x", agentId: "claude", updatedAt: 5 },
                noAgent: { cliSessionId: "sess-x", cwd: "c", updatedAt: 5 },
                badTime: { ...good, updatedAt: "yesterday" },
                scalar: "sess-abc"
            })
        )
        __resetForTest()

        expect(Object.keys(all())).toEqual(["good"])
        expect(get("good")).toEqual(good)
        expect(get("badId")).toBeUndefined()
    })

    it("treats a hand-edited __proto__ key as an ordinary key, not a prototype swap", () => {
        const good = { cliSessionId: "sess-ok", cwd: "D:/repos/app", agentId: "claude", updatedAt: 5 }
        writeFileSync(file(), `{"__proto__": ${JSON.stringify(good)}}`)
        __resetForTest()

        expect(get("__proto__")).toEqual(good)
        expect(Object.keys(all())).toEqual(["__proto__"])
        expect(({} as Record<string, unknown>).cliSessionId).toBeUndefined()
    })

    it("does not answer for Object prototype names", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")

        expect(get("constructor")).toBeUndefined()
        expect(get("__proto__")).toBeUndefined()
        expect(get("toString")).toBeUndefined()
    })

    it("treats a corrupt store as empty instead of throwing", () => {
        writeFileSync(file(), "{ this is not json")
        __resetForTest() // drop the cache so the next read actually hits the file

        expect(() => all()).not.toThrow()
        expect(all()).toEqual({})
    })
})

describe("prune (pure)", () => {
    const entry = (updatedAt: number): AgentSessionEntry => ({
        cliSessionId: "s",
        cwd: "c",
        agentId: "claude",
        updatedAt
    })

    it("drops entries older than the age cap", () => {
        const now = 1_000_000_000
        const out = prune({ fresh: entry(now - 1000), stale: entry(now - MAX_AGE_MS - 1) }, now)

        expect(Object.keys(out)).toEqual(["fresh"])
    })

    it("keeps the newest MAX_ENTRIES when there are too many", () => {
        const now = 1_000_000_000
        const many: Record<string, AgentSessionEntry> = {}
        for (let i = 0; i < MAX_ENTRIES + 25; i++) many["t" + i] = entry(now - i)
        const out = prune(many, now)

        expect(Object.keys(out)).toHaveLength(MAX_ENTRIES)
        expect(out["t0"]).toBeDefined() // newest survives
        expect(out["t" + (MAX_ENTRIES + 24)]).toBeUndefined() // oldest does not
    })

    it("leaves a small, fresh store alone", () => {
        const now = 1_000_000_000
        const input = { a: entry(now), b: entry(now - 5) }

        expect(prune(input, now)).toEqual(input)
    })
})
