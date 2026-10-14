import { describe, it, expect, vi } from "vitest"
import { mkdirSync, writeFileSync, utimesSync } from "fs"
import { join } from "path"
import { encodeProjectDir } from "../src/shared/paths"

// listSessions reads ~/.claude; point it at a scratch home, never the real one.
// vi.hoisted runs before imports, so it loads its own modules.
const fakeHome = await vi.hoisted(async () => {
    const fs = await import("fs")
    const os = await import("os")
    const path = await import("path")
    return fs.mkdtempSync(path.join(os.tmpdir(), "devdeck-transcripts-"))
})
vi.mock("os", async (orig) => ({ ...(await orig<typeof import("os")>()), homedir: () => fakeHome }))

import { parseTail, listSessions, PROMPT_MAX } from "../src/main/transcripts"

const row = (o: Record<string, unknown>): string => JSON.stringify(o)

describe("parseTail", () => {
    it("takes the last human prompt and counts the prompts it saw", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "first" } }),
            row({ type: "assistant", timestamp: "2026-09-16T02:00:05.000Z", message: { role: "assistant", content: [{ type: "text", text: "ok" }] } }),
            row({ type: "user", timestamp: "2026-09-16T02:01:00.000Z", message: { role: "user", content: "second" } })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("second")
        expect(p.messageCount).toBe(2)
        expect(p.when).toBe(Date.parse("2026-09-16T02:01:00.000Z"))
        expect(p.sessionId).toBe("abc")
    })

    it("discards a leading partial line — the tail cuts mid-record", () => {
        const text =
            '{"type":"user","message":{"role":"user","content":"TRUNCA' +
            "\n" +
            row({ type: "user", timestamp: "2026-09-16T02:01:00.000Z", message: { role: "user", content: "whole" } })

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("whole")
        expect(p.messageCount).toBe(1)
    })

    it("reads content that arrives as an array of parts", () => {
        const text = row({
            type: "user",
            timestamp: "2026-09-16T02:00:00.000Z",
            message: { role: "user", content: [{ type: "text", text: "from an array" }] }
        })

        expect(parseTail("abc", text).lastPrompt).toBe("from an array")
    })

    it("does not treat a tool result or a meta row as something a human typed", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "real prompt" } }),
            row({ type: "user", timestamp: "2026-09-16T02:00:01.000Z", isMeta: true, message: { role: "user", content: "<system-reminder>" } }),
            row({
                type: "user",
                timestamp: "2026-09-16T02:00:02.000Z",
                message: { role: "user", content: [{ type: "tool_result", content: "exit 0" }] }
            })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("real prompt")
        expect(p.messageCount).toBe(1)
    })

    it("truncates a long prompt and collapses its newlines", () => {
        const long = "x".repeat(400)
        const text = row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: `a\nb\n${long}` } })

        const got = parseTail("abc", text).lastPrompt

        expect(got.length).toBeLessThanOrEqual(PROMPT_MAX + 1) // +1 for the ellipsis
        expect(got).not.toContain("\n")
        expect(got.endsWith("…")).toBe(true)
    })

    it("survives a file of garbage without throwing", () => {
        const p = parseTail("abc", "not json\nalso not json\n")
        expect(p).toEqual({ sessionId: "abc", when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" })
    })

    it("returns an empty preview for an empty file", () => {
        expect(parseTail("abc", "")).toEqual({ sessionId: "abc", when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" })
    })

    it("takes Claude's own title and the branch, newest of each", () => {
        const text = [
            "fragment",
            row({ type: "ai-title", aiTitle: "Old title", sessionId: "abc" }),
            row({ type: "user", gitBranch: "main", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "p" } }),
            row({ type: "ai-title", aiTitle: "Fix PTY replay", sessionId: "abc" }),
            row({ type: "assistant", gitBranch: "feat/resume", timestamp: "2026-09-16T02:00:05.000Z", message: { role: "assistant", content: [] } }),
            row({ type: "system", gitBranch: "" })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.title).toBe("Fix PTY replay")
        expect(p.branch).toBe("feat/resume") // an empty gitBranch does not erase a known one
    })

    it("degrades to today's preview when the undocumented records are absent", () => {
        // ai-title is not a documented format. Losing it must cost the label,
        // not the row.
        const text = row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "only a prompt" } })

        const p = parseTail("abc", text)

        expect(p.title).toBe("")
        expect(p.branch).toBe("")
        expect(p.lastPrompt).toBe("only a prompt")
    })

    it("does not count an ai-title record as a prompt", () => {
        const text = row({ type: "ai-title", aiTitle: "T", sessionId: "abc" })
        expect(parseTail("abc", text).messageCount).toBe(0)
    })
})

describe("listSessions", () => {
    it("marks a transcript modified after DevDeck started as written since launch", () => {
        const cwd = "C:/scratch/repo"
        const dir = join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, "old.jsonl"), "{}\n")
        writeFileSync(join(dir, "new.jsonl"), "{}\n")
        utimesSync(join(dir, "old.jsonl"), new Date(1_000_000), new Date(1_000_000))
        utimesSync(join(dir, "new.jsonl"), new Date(3_000_000), new Date(3_000_000))

        const got = listSessions(cwd, 2_000_000)

        expect(got.map((t) => [t.sessionId, t.writtenSinceLaunch])).toEqual([
            ["new", true],
            ["old", false]
        ])
    })
})
