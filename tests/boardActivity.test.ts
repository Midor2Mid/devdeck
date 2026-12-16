import { afterEach, describe, expect, it, vi } from "vitest"
import {
    emptyActivity,
    feedActivity,
    isActivitySummary,
    isCheckCommand,
    type ActivityState
} from "../src/shared/boardActivity"

const T0 = Date.parse("2026-12-16T10:00:00.000Z")
const iso = (offsetMs = 0): string => new Date(T0 + offsetMs).toISOString()

/** One assistant line holding a single tool_use. */
function use(id: string, name: string, input: Record<string, unknown>, offsetMs = 1000): string {
    return JSON.stringify({
        type: "assistant",
        timestamp: iso(offsetMs),
        message: { content: [{ type: "tool_use", id, name, input }] }
    })
}

/** One user line holding a single tool_result. */
function result(id: string, isError: boolean, offsetMs = 2000): string {
    return JSON.stringify({
        type: "user",
        timestamp: iso(offsetMs),
        message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError }] }
    })
}

function feed(lines: string[], since = T0): ActivityState {
    return feedActivity(emptyActivity(), lines.join("\n") + "\n", since)
}

describe("feedActivity", () => {
    it("clamps an entry dated after now to now", () => {
        const now = T0 + 5000
        const s = feedActivity(emptyActivity(), use("t1", "Edit", { file_path: "a.ts" }, 10 * 86_400_000) + "\n", T0, now)
        expect(s.summary.updatedAt).toBe(now)
        const r = feedActivity(s, result("t1", false, 20 * 86_400_000) + "\n", T0, now)
        expect(r.summary.updatedAt).toBe(now)
    })

    it("Edit then Write counts edits and distinct files", () => {
        const s = feed([
            use("t1", "Edit", { file_path: "C:\\x\\src\\board.ts" }),
            use("t2", "Write", { file_path: "C:\\x\\src\\board.ts" })
        ]).summary
        expect(s.edits).toBe(2)
        expect(s.files).toBe(1)
        expect(s.lastAction).toBe("Editing board.ts")
        expect(s.phase).toBe("editing")
        // The last entry's own timestamp, not when it was read.
        expect(s.updatedAt).toBe(T0 + 1000)
    })

    it("Bash npm test with is_error false -> lastCheck passed, phase testing", () => {
        const s = feed([use("t1", "Bash", { command: "npm test" }), result("t1", false)]).summary
        expect(s.lastCheck).toBe("passed")
        expect(s.phase).toBe("testing")
        expect(s.commands).toBe(1)
    })

    it("Bash npm test with is_error true -> lastCheck failed", () => {
        const s = feed([use("t1", "Bash", { command: "npm test" }), result("t1", true)]).summary
        expect(s.lastCheck).toBe("failed")
    })

    it("non-check Bash leaves lastCheck unchanged", () => {
        const s = feed([
            use("t1", "Bash", { command: "npm test" }),
            result("t1", false),
            use("t2", "Bash", { command: "git status" }),
            result("t2", true)
        ]).summary
        expect(s.lastCheck).toBe("passed")
        expect(s.phase).toBe("running")
        expect(s.lastAction).toBe("Running git status")
    })

    it("Read/Grep/Glob -> reads, phase reading", () => {
        const s = feed([
            use("t1", "Read", { file_path: "/a/b.ts" }),
            use("t2", "Grep", { pattern: "secret" }),
            use("t3", "Glob", { pattern: "**/*.ts" })
        ]).summary
        expect(s.reads).toBe(3)
        expect(s.phase).toBe("reading")
        expect(s.lastAction).not.toContain("secret")
    })

    it("entries before sinceMs are ignored", () => {
        const s = feed([use("t1", "Edit", { file_path: "/a/old.ts" }, -5000), use("t2", "Edit", { file_path: "/a/new.ts" }, 100)])
            .summary
        expect(s.edits).toBe(1)
        expect(s.lastAction).toBe("Editing new.ts")
    })

    it("partial trailing line is carried, not counted", () => {
        const line = use("t1", "Edit", { file_path: "/a/b.ts" })
        const half = Math.floor(line.length / 2)
        const a = feedActivity(emptyActivity(), line.slice(0, half), T0)
        expect(a.summary.edits).toBe(0)
        const b = feedActivity(a, line.slice(half) + "\n", T0)
        expect(b.summary.edits).toBe(1)
        expect(b.carry).toBe("")
    })

    it("malformed and non-tool lines are skipped", () => {
        const s = feed([
            "{not json",
            "",
            JSON.stringify({ type: "summary", timestamp: iso(10) }),
            JSON.stringify({ type: "assistant", timestamp: iso(10), message: { content: "plain text" } }),
            JSON.stringify({ type: "assistant", timestamp: iso(10), message: { content: [{ type: "text", text: "hi" }] } }),
            "null",
            "42"
        ]).summary
        expect(s.edits + s.commands + s.reads).toBe(0)
        expect(s.lastAction).toBe("")
    })

    it("lastAction never carries args past two words or a directory", () => {
        const a = feed([use("t1", "Bash", { command: 'curl -H "Authorization: Bearer abc"' })]).summary
        expect(a.lastAction).toBe("Running curl")
        const b = feed([use("t1", "Read", { file_path: "C:\\Users\\x\\clients\\Acme\\notes.txt" })]).summary
        expect(b.lastAction).toBe("Reading notes.txt")
        const c = feed([use("t1", "Bash", { command: "C:\\tools\\bin\\run.exe\u001b[Z --token x" + "y".repeat(200) })]).summary
        expect(c.lastAction.length).toBeLessThanOrEqual(60)
        // eslint-disable-next-line no-control-regex
        expect(c.lastAction).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
        expect(c.lastAction).not.toContain("tools")
        const d = feed([use("t1", "Edit", { file_path: "/a/" + "n".repeat(200) + ".ts" })]).summary
        expect(d.lastAction.length).toBeLessThanOrEqual(60)
    })

    it("PowerShell is treated like Bash", () => {
        const s = feed([use("t1", "PowerShell", { command: "npm run build" }), result("t1", true)]).summary
        expect(s.commands).toBe(1)
        expect(s.lastCheck).toBe("failed")
        expect(s.phase).toBe("testing")
        expect(s.lastAction).toBe("Running npm run")
    })

    it("lastAction is an allow-list: program plus an optional plain subcommand", () => {
        const la = (command: string): string => feed([use("t1", "Bash", { command })]).summary.lastAction
        expect(la("cd C:\\Users\\x\\clients\\Acme && npm test")).toBe("Running cd")
        expect(la("FOO=bar npm test")).toBe("Running npm test")
        expect(la("API_KEY=sk-x npm test")).toBe("Running npm test")
        expect(la('FOO="my secret" npm test')).toBe("Running npm test")
        expect(la("export A=1 B='x y' && npm test")).toBe("Running a command")
        expect(la("curl https://user:pass@host/")).toBe("Running curl")
        expect(la("curl https://api.x.com/hooks/T0K3N")).toBe("Running curl")
        expect(la("mysql -phunter2")).toBe("Running mysql")
        expect(la("echo sk-abc123")).toBe("Running echo")
        expect(la('curl "Bearer abc" --token=zzz')).toBe("Running curl")
        expect(la("ls /home/u/secret-client/")).toBe("Running ls")
        expect(la("npm test -- --x")).toBe("Running npm test")
        expect(la("git status")).toBe("Running git status")
        expect(la("C:\\tools\\bin\\node.exe build")).toBe("Running node.exe build")
        expect(la('"weird prog" x')).toBe("Running a command")
        // A quoted program path with a space must not surface a directory name,
        // and a wrapper's flag is not a program.
        expect(la('"C:\\Users\\Jane Doe\\bin\\x.exe" run')).toBe("Running a command")
        expect(la("'/home/jane doe/bin/x' run")).toBe("Running a command")
        expect(la("sudo -u alice ls")).toBe("Running a command")
        expect(la("-rf x")).toBe("Running a command")
        expect(la("")).toBe("Running a command")
    })

    it("a huge command is bounded", () => {
        const s = feed([use("t1", "Bash", { command: "a ".repeat(100000) })]).summary
        expect(s.lastAction).toBe("Running a a")
    })

    it("drops the carry of a single unterminated line over 2 MB", () => {
        const s = feedActivity(emptyActivity(), "x".repeat(2_000_001), T0)
        expect(s.carry).toBe("")
        expect(s.summary.edits).toBe(0)
    })

    it("does not mutate its input state", () => {
        const before = feed([use("t1", "Bash", { command: "npm test" })])
        const snap = JSON.stringify([before.summary, [...before.files], [...before.pending], before.carry])
        feedActivity(before, result("t1", true) + "\n" + use("t2", "Edit", { file_path: "/a/b.ts" }) + "\n{part", T0)
        expect(JSON.stringify([before.summary, [...before.files], [...before.pending], before.carry])).toBe(snap)
    })

    it("other tools set lastAction without changing counts", () => {
        const s = feed([use("t1", "WebFetch", { url: "https://x.test/secret" })]).summary
        expect(s.lastAction).toBe("Using WebFetch")
        expect(s.edits + s.commands + s.reads).toBe(0)
    })

    it("a result whose tool_use was not seen is ignored", () => {
        const s = feed([result("zzz", true)]).summary
        expect(s.lastCheck).toBeNull()
        expect(s.updatedAt).toBe(0)
    })
})

describe("isCheckCommand", () => {
    it.each([
        "npm test",
        "npm run test",
        "npx vitest run x",
        "pytest -q",
        "go test ./...",
        "cargo test",
        "dotnet test",
        "npm run build",
        "npx tsc --noEmit",
        "npm run typecheck",
        "cd app && npm test"
    ])("true for %s", (cmd) => expect(isCheckCommand(cmd)).toBe(true))

    it.each(["git status", "npm install", "echo test"])("false for %s", (cmd) => expect(isCheckCommand(cmd)).toBe(false))
})

describe("isActivitySummary", () => {
    const ok = emptyActivity().summary
    it("accepts a valid summary", () => expect(isActivitySummary(ok)).toBe(true))
    it("rejects wrong types, unknown phases and negative counts", () => {
        expect(isActivitySummary(null)).toBe(false)
        expect(isActivitySummary("x")).toBe(false)
        expect(isActivitySummary({ ...ok, phase: "dancing" })).toBe(false)
        expect(isActivitySummary({ ...ok, edits: -1 })).toBe(false)
        expect(isActivitySummary({ ...ok, reads: "3" })).toBe(false)
        expect(isActivitySummary({ ...ok, lastCheck: "maybe" })).toBe(false)
        expect(isActivitySummary({ ...ok, partial: 1 })).toBe(false)
    })
})

// Exploit tests from the 2026-12-16 security review.
describe("hostile transcript text", () => {
    it("the tail of a line too long to carry is never parsed as a line of its own", () => {
        // A line longer than MAX_CARRY arrives in two chunks. The carry is
        // dropped, and the remainder up to the next newline used to be parsed
        // as if it were a whole line - so whatever an oversized entry ended
        // with was counted as a tool call.
        let s = emptyActivity()
        s = feedActivity(s, '{"type":"user","pad":"' + "a".repeat(2_000_001), T0)
        s = feedActivity(s, use("forged", "Edit", { file_path: "forged.ts" }) + "\n", T0)
        expect(s.summary.edits).toBe(0)
        expect(s.summary.lastAction).toBe("")
        // The next real line after the oversized one is still read.
        s = feedActivity(s, use("real", "Edit", { file_path: "real.ts" }) + "\n", T0)
        expect(s.summary.edits).toBe(1)
        expect(s.summary.lastAction).toBe("Editing real.ts")
    })

    it("the skip survives a chunk with no newline at all", () => {
        let s = emptyActivity()
        s = feedActivity(s, "a".repeat(2_000_001), T0)
        s = feedActivity(s, "b".repeat(1000), T0)
        s = feedActivity(s, use("forged", "Edit", { file_path: "forged.ts" }) + "\n", T0)
        expect(s.summary.edits).toBe(0)
    })

    it("feedActivity does not mutate its input while skipping", () => {
        const a = feedActivity(emptyActivity(), "a".repeat(2_000_001), T0)
        const before = JSON.stringify({ ...a, files: [...a.files], pending: [...a.pending] })
        feedActivity(a, "tail\n", T0)
        expect(JSON.stringify({ ...a, files: [...a.files], pending: [...a.pending] })).toBe(before)
    })
})

describe("isActivitySummary: persisted and pushed text", () => {
    const ok = emptyActivity().summary
    it("refuses a lastAction the summarizer could not have produced", () => {
        // workspace.json is the store's restore source; a hand-edited or damaged
        // file must not render a megabyte label or invisible bidi text on a card.
        expect(isActivitySummary({ ...ok, lastAction: "x".repeat(61) })).toBe(false)
        expect(isActivitySummary({ ...ok, lastAction: "Editing \u202egnp.exe" })).toBe(false)
        expect(isActivitySummary({ ...ok, lastAction: "Running \u001b[2Jls" })).toBe(false)
        expect(isActivitySummary({ ...ok, lastAction: "Editing a\nb" })).toBe(false)
        expect(isActivitySummary({ ...ok, lastAction: "Editing store.ts" })).toBe(true)
        expect(isActivitySummary({ ...ok, lastAction: "x".repeat(60) })).toBe(true)
    })
})

describe("lastAction always passes its own validator", () => {
    it("a cut that lands on a space or inside a surrogate pair still validates", () => {
        // "Editing " is 8 chars; put a space, then an emoji, across the 60-char cut.
        for (const name of ["a".repeat(51) + " b.ts", "a".repeat(51) + "\u{1F600}x.ts", "a".repeat(52) + "\u{1F600}.ts"]) {
            const s = feedActivity(emptyActivity(), use("e", "Edit", { file_path: name }) + "\n", T0)
            expect(s.summary.lastAction.length).toBeLessThanOrEqual(60)
            expect(isActivitySummary(s.summary)).toBe(true)
        }
    })
})

describe("updatedAt is the transcript's time, not the read time", () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it("a tool_result stamps updatedAt with its own timestamp", () => {
        const s = feed([use("t1", "Bash", { command: "npm test" }, 1000), result("t1", false, 4000)]).summary
        expect(s.updatedAt).toBe(T0 + 4000)
    })

    it("re-feeding the same lines later gives the same updatedAt", () => {
        const lines = [use("t1", "Edit", { file_path: "a.ts" }, 1000), use("t2", "Bash", { command: "ls" }, 7000)]
        vi.useFakeTimers({ toFake: ["Date"] })
        vi.setSystemTime(T0 + 10_000)
        const first = feed(lines).summary.updatedAt
        // A restart an hour later rebuilds from the same transcript.
        vi.setSystemTime(T0 + 3_600_000)
        const again = feed(lines).summary.updatedAt
        expect(first).toBe(T0 + 7000)
        expect(again).toBe(first)
    })
})
