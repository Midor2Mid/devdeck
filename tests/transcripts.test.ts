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

import { parseTail, listSessions, lastExchange, PROMPT_MAX, TAIL_BYTES } from "../src/main/transcripts"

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

    it("skips an unparseable line and reads the rest", () => {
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

    it("takes a last-prompt record when the tail holds no user row", () => {
        const text = row({ type: "last-prompt", lastPrompt: "from the\nrecord", sessionId: "abc" })

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("from the record")
        expect(p.messageCount).toBe(0)
    })

    it("prefers last-prompt over an older user row", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "older row" } }),
            row({ type: "last-prompt", lastPrompt: "newest", sessionId: "abc" })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("newest")
        expect(p.messageCount).toBe(1)
    })

    it("ignores an empty last-prompt and falls back to the user row", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "the row" } }),
            row({ type: "last-prompt", lastPrompt: "  " })
        ].join("\n")

        expect(parseTail("abc", text).lastPrompt).toBe("the row")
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

        const got = listSessions(cwd, 2_000_000)!

        expect(got.map((t) => [t.sessionId, t.writtenSinceLaunch])).toEqual([
            ["new", true],
            ["old", false]
        ])
    })

    it("omits a file whose basename would read as a flag", () => {
        const cwd = "C:/scratch/flags"
        const dir = join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, "--dangerously-skip-permissions.jsonl"), "{}\n")
        writeFileSync(join(dir, "-x.jsonl"), "{}\n")
        writeFileSync(join(dir, "fine.jsonl"), "{}\n")

        expect(listSessions(cwd)!.map((t) => t.sessionId)).toEqual(["fine"])
    })

    it("returns [] for a folder that does not exist, but null when it cannot be read", () => {
        expect(listSessions("C:/scratch/never-existed")).toEqual([])
        // A file where the directory should be: readdir fails with ENOTDIR, not ENOENT.
        const cwd = "C:/scratch/notadir"
        const dir = join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
        mkdirSync(join(fakeHome, ".claude", "projects"), { recursive: true })
        writeFileSync(dir, "i am a file")
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        expect(listSessions(cwd)).toBeNull()
        warn.mockRestore()
    })
})

describe("lastExchange", () => {
    const cwd = "C:/scratch/exchange"
    const dirOf = (): string => join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
    const write = (name: string, text: string): void => {
        mkdirSync(dirOf(), { recursive: true })
        writeFileSync(join(dirOf(), name), text)
    }
    const ts = "2026-09-16T02:00:00.000Z"
    const prompt = (content: string): string => row({ type: "user", timestamp: ts, message: { role: "user", content } })

    it("counts the first line of a file that fits in one window (no drop from byte 0)", () => {
        const text = [prompt("first line prompt"), prompt("second")].join("\n") + "\n"
        expect(Buffer.byteLength(text)).toBeLessThan(TAIL_BYTES)
        write("small.jsonl", text)

        const p = lastExchange(cwd, "small")

        expect(p).not.toBeNull()
        expect(p!.messageCount).toBe(2)
        expect(p!.lastPrompt).toBe("second")
    })

    it("drops the fragment when the window starts mid-record and reads the prompts after it", () => {
        // Every row has the same length, so the window's start offset is known.
        const lines = Array.from({ length: 600 }, (_, i) =>
            prompt(`p${String(i).padStart(4, "0")} ` + "x".repeat(900))
        )
        const text = lines.join("\n") + "\n"
        const size = Buffer.byteLength(text)
        const rowBytes = Buffer.byteLength(lines[0]) + 1
        const start = size - TAIL_BYTES
        // Must start inside a record, or the case under test is not exercised.
        expect(start % rowBytes).not.toBe(0)
        const firstWhole = Math.ceil(start / rowBytes)
        write("big.jsonl", text)

        const p = lastExchange(cwd, "big")

        expect(p).not.toBeNull()
        expect(p!.lastPrompt.startsWith("p0599 ")).toBe(true)
        expect(p!.messageCount).toBe(600 - firstWhole)
    })

    it("refuses an id that is not a bare basename, even when the target file exists", () => {
        write("good.jsonl", prompt("reachable"))
        mkdirSync(join(dirOf(), "a"), { recursive: true })
        writeFileSync(join(dirOf(), "a", "b.jsonl"), prompt("nested"))
        writeFileSync(join(dirOf(), "..", "x.jsonl"), prompt("outside"))

        expect(lastExchange(cwd, "good")).not.toBeNull()
        expect(lastExchange(cwd, "../x")).toBeNull()
        expect(lastExchange(cwd, "a/b")).toBeNull()
    })

    it("returns null for an id that reads as a flag, even when the file exists", () => {
        write("-x.jsonl", prompt("flag"))
        write("--flag.jsonl", prompt("flag"))

        expect(lastExchange(cwd, "-x")).toBeNull()
        expect(lastExchange(cwd, "--flag")).toBeNull()
    })

    it("returns null when one record is bigger than the window, since no complete line exists", () => {
        // Exists and is readable, but nothing in the window is a whole line.
        write("nonl.jsonl", row({ type: "user", timestamp: ts, message: { role: "user", content: "y".repeat(TAIL_BYTES + 1000) } }))

        expect(lastExchange(cwd, "nonl")).toBeNull()
    })
})
