import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import * as fs from "fs"
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, symlinkSync, renameSync, truncateSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { encodeProjectDir } from "../src/shared/paths"
import type { ActivitySummary } from "../src/shared/boardActivity"

// agentSessions imports electron's `app`; the watcher only needs `get`, so the
// module is replaced with a map the tests write into.
const h = vi.hoisted(() => ({
    sessions: {} as Record<string, { cliSessionId: string; cwd: string; agentId: string; updatedAt: number }>
}))
vi.mock("electron", () => ({
    app: { getPath: () => tmpdir() },
    ipcMain: { on: () => undefined }
}))
vi.mock("../src/main/agentSessions", () => ({
    get: (termId: string) => h.sessions[termId]
}))

import { setWatchList, tick, stopAll, onActivity, parseWatchList, __resetForTest } from "../src/main/boardActivity"

const T0 = Date.parse("2026-12-16T10:00:00.000Z")

function iso(ms: number): string {
    return new Date(ms).toISOString()
}
function edit(path: string, at = T0 + 1000): string {
    return (
        JSON.stringify({
            type: "assistant",
            timestamp: iso(at),
            message: { content: [{ type: "tool_use", id: "e" + Math.random(), name: "Edit", input: { file_path: path } }] }
        }) + "\n"
    )
}
function bash(cmd: string, at = T0 + 1000): string {
    return (
        JSON.stringify({
            type: "assistant",
            timestamp: iso(at),
            message: { content: [{ type: "tool_use", id: "b" + Math.random(), name: "Bash", input: { command: cmd } }] }
        }) + "\n"
    )
}

let root: string
let cwd: string
let dir: string
let pushes: Array<[string, ActivitySummary]>

function opts(extra: Record<string, unknown> = {}): { root: string } {
    return { root, ...extra }
}
function transcript(id: string, body: string, folder = dir): string {
    const f = join(folder, id + ".jsonl")
    writeFileSync(f, body)
    return f
}

beforeEach(() => {
    __resetForTest()
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    root = mkdtempSync(join(tmpdir(), "bact-"))
    cwd = "D:\\work\\repo"
    dir = join(root, encodeProjectDir(cwd))
    mkdirSync(dir, { recursive: true })
    for (const k of Object.keys(h.sessions)) delete h.sessions[k]
    pushes = []
    onActivity((id, s) => pushes.push([id, s]))
})
afterEach(() => {
    stopAll()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe("board activity watcher", () => {
    it("resolves via agentSessions entry and pushes a summary on first tick", async () => {
        transcript("sess-a", edit("D:\\work\\repo\\src\\board.ts") + edit("D:\\work\\repo\\src\\x.ts"))
        // A decoy that the fallback would otherwise also see.
        transcript("sess-b", bash("npm test"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 + 500 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(1)
        const [id, s] = pushes[0]
        expect(id).toBe("c1")
        expect(s.edits).toBe(2)
        expect(s.files).toBe(2)
        expect(s.commands).toBe(0)
        expect(s.lastAction).toBe("Editing x.ts")
        expect(s.partial).toBe(false)
    })

    it("falls back to the single transcript started after dispatchedAt", async () => {
        const f = transcript("sess-new", bash("npm test"))
        // An older transcript in the same folder, last written before dispatch.
        const old = transcript("sess-old", edit("a.ts"))
        fs.utimesSync(old, new Date(T0 - 60_000), new Date(T0 - 60_000))
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(1)
        expect(pushes[0][1].commands).toBe(1)
        expect(pushes[0][1].phase).toBe("testing")
    })

    it("two cards same cwd: second card gets null until hook match", async () => {
        const f = transcript("sess-a", edit("a.ts"))
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        setWatchList(
            [
                { cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true },
                { cardId: "c2", termId: "t2", cwd, dispatchedAt: T0 + 100, doing: true }
            ],
            opts()
        )
        await tick()
        // One transcript, two unresolved cards that would both take it: neither
        // guesses. Nothing is pushed for an ambiguous card.
        expect(pushes).toHaveLength(0)

        // The hook names c1's session; c2 is still unresolved and stays silent.
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 + 6000 }
        await tick()
        expect(pushes.map((p) => p[0])).toEqual(["c1"])

        // A second transcript appears; c1 has claimed sess-a, so c2 now has
        // exactly one unclaimed candidate.
        const g = transcript("sess-b", bash("ls"))
        fs.utimesSync(g, new Date(T0 + 7_000), new Date(T0 + 7_000))
        await tick()
        expect(pushes.map((p) => p[0])).toEqual(["c1", "c2"])
        expect(pushes[1][1].commands).toBe(1)
    })

    it("reads only new bytes on later ticks", async () => {
        const first = edit("a.ts")
        const f = transcript("sess-a", first)
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        const sizes: number[] = []
        const realOpen = fs.promises.open.bind(fs.promises)
        vi.spyOn(fs.promises, "open").mockImplementation(async (...args: Parameters<typeof fs.promises.open>) => {
            const handle = await realOpen(...args)
            const realRead = handle.read.bind(handle)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ;(handle as any).read = async (...r: any[]) => {
                const res = await realRead(...r)
                sizes.push(res.bytesRead)
                return res
            }
            return handle
        })
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(sizes.reduce((a, b) => a + b, 0)).toBe(Buffer.byteLength(first))
        sizes.length = 0
        const more = bash("npm test")
        appendFileSync(f, more)
        await tick()
        expect(sizes.reduce((a, b) => a + b, 0)).toBe(Buffer.byteLength(more))
        expect(pushes).toHaveLength(2)
        expect(pushes[1][1].commands).toBe(1)
        expect(pushes[1][1].edits).toBe(1)
    })

    it("adds the matched session's tokens to the card, reading only new bytes", async () => {
        const usageRow = (id: string, output: number, at = T0 + 1000): string =>
            JSON.stringify({
                type: "assistant",
                timestamp: iso(at),
                requestId: "req_" + id,
                message: {
                    id,
                    model: "claude-opus-5-5",
                    content: [{ type: "text", text: "ok" }],
                    usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 }
                }
            }) + "\n"
        const f = transcript("sess-a", usageRow("m1", 5) + usageRow("m1", 40))
        // A decoy in the same folder whose tokens must never reach the card.
        transcript("sess-b", usageRow("z", 999_999))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes.at(-1)![1].usage).toMatchObject({ input: 2, output: 40, cacheRead: 100, cacheCreate: 10 })
        appendFileSync(f, usageRow("m2", 7, T0 + 2000))
        await tick()
        expect(pushes.at(-1)![1].usage).toMatchObject({ input: 4, output: 47, cacheRead: 200, cacheCreate: 20 })
    })

    it("an unmatched card gets no usage at all", async () => {
        // Two cards, one transcript, no hook: neither is matched, nothing is pushed.
        const f = transcript("sess-a", edit("a.ts"))
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        setWatchList(
            [
                { cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true },
                { cardId: "c2", termId: "t2", cwd, dispatchedAt: T0, doing: true }
            ],
            opts()
        )
        await tick()
        expect(pushes).toHaveLength(0)
    })

    it("pushes only on change", async () => {
        transcript("sess-a", edit("a.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        await tick()
        expect(pushes).toHaveLength(1)
    })

    it("reconcile: removed card stops tailing, interval stops when list empty", async () => {
        const fa = transcript("sess-a", edit("a.ts"))
        const fb = transcript("sess-b", edit("b.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        h.sessions["t2"] = { cliSessionId: "sess-b", cwd, agentId: "claude", updatedAt: T0 }
        expect(vi.getTimerCount()).toBe(0)
        setWatchList(
            [
                { cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true },
                { cardId: "c2", termId: "t2", cwd, dispatchedAt: T0, doing: true }
            ],
            opts()
        )
        expect(vi.getTimerCount()).toBe(1)
        await tick()
        expect(pushes).toHaveLength(2)

        setWatchList([{ cardId: "c2", termId: "t2", cwd, dispatchedAt: T0, doing: true }], opts())
        expect(vi.getTimerCount()).toBe(1)
        appendFileSync(fa, bash("ls"))
        appendFileSync(fb, bash("ls"))
        await tick()
        expect(pushes.slice(2).map((p) => p[0])).toEqual(["c2"])

        setWatchList([], opts())
        expect(vi.getTimerCount()).toBe(0)
        appendFileSync(fb, bash("ls"))
        await tick()
        expect(pushes).toHaveLength(3)
    })

    it("the interval drives tick every 2000 ms", async () => {
        transcript("sess-a", edit("a.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        vi.advanceTimersByTime(1999)
        expect(pushes).toHaveLength(0)
        vi.advanceTimersByTime(1)
        // A tick is now in flight; calling tick() joins it rather than starting
        // a second one, so exactly one push results.
        await tick()
        expect(pushes).toHaveLength(1)
    })

    it("rebuild caps at 64 MB and marks partial", async () => {
        // 10 edits of distinct files; a cap that only covers about the last 3.
        const lines = Array.from({ length: 10 }, (_, i) => edit(`f${i}.ts`))
        transcript("sess-a", lines.join(""))
        const cap = Buffer.byteLength(lines[9]) * 3 + 10
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts({ cap }))
        await tick()
        expect(pushes).toHaveLength(1)
        const s = pushes[0][1]
        expect(s.partial).toBe(true)
        // The cut lands inside line 7 (index 6); that fragment is dropped, not half-parsed.
        expect(s.edits).toBe(3)
        expect(s.lastAction).toBe("Editing f9.ts")
    })

    it("a transcript under the cap is not partial", async () => {
        transcript("sess-a", edit("a.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts({ cap: 1_000_000 }))
        await tick()
        expect(pushes[0][1].partial).toBe(false)
    })

    it("rejects a session id not matching SESSION_ID_RE and never opens a path outside root", async () => {
        // A secret outside the projects root, and a transcript one level up.
        const outside = mkdtempSync(join(tmpdir(), "bact-out-"))
        writeFileSync(join(outside, "x.jsonl"), edit("secret.ts"))
        writeFileSync(join(root, "-evil.jsonl"), edit("evil.ts"))
        const opened: string[] = []
        const realOpen = fs.promises.open.bind(fs.promises)
        vi.spyOn(fs.promises, "open").mockImplementation(async (...args: Parameters<typeof fs.promises.open>) => {
            opened.push(String(args[0]))
            return realOpen(...args)
        })
        h.sessions["t1"] = { cliSessionId: "../../x", cwd, agentId: "claude", updatedAt: T0 }
        h.sessions["t2"] = { cliSessionId: "-evil", cwd: "..", agentId: "claude", updatedAt: T0 }
        setWatchList(
            [
                { cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true },
                { cardId: "c2", termId: "t2", cwd: "..", dispatchedAt: T0, doing: true },
                { cardId: "c3", termId: "t3", cwd: outside, dispatchedAt: T0, doing: true },
                { cardId: "c4", termId: "t4", cwd: "", dispatchedAt: T0, doing: true }
            ],
            opts()
        )
        await tick()
        expect(pushes).toHaveLength(0)
        for (const p of opened) expect(p.startsWith(dir) || p.startsWith(join(root, encodeProjectDir("..")))).toBe(true)
        expect(opened.some((p) => p.startsWith(outside))).toBe(false)
    })

    it("refuses a symlinked transcript", async () => {
        const outside = mkdtempSync(join(tmpdir(), "bact-out-"))
        const target = join(outside, "real.jsonl")
        writeFileSync(target, edit("secret.ts"))
        try {
            symlinkSync(target, join(dir, "sess-link.jsonl"), "file")
        } catch {
            return // creating symlinks needs Developer Mode or admin on Windows
        }
        h.sessions["t1"] = { cliSessionId: "sess-link", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
    })

    it("follows a new cliSessionId for the same termId (/clear)", async () => {
        transcript("sess-a", edit("a.ts") + edit("b.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes[0][1].edits).toBe(2)
        transcript("sess-c", bash("npm test", T0 + 9000))
        h.sessions["t1"] = { cliSessionId: "sess-c", cwd, agentId: "claude", updatedAt: T0 + 9000 }
        await tick()
        expect(pushes).toHaveLength(2)
        // The new conversation is summarised on its own (see the module comment).
        expect(pushes[1][1].edits).toBe(0)
        expect(pushes[1][1].commands).toBe(1)
    })

    it("never switches a card outside Doing to a different transcript (/clear in a filed card's pane)", async () => {
        transcript("sess-a", edit("a.ts") + edit("b.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes[0][1].edits).toBe(2)
        // Filed: the same card, now outside Doing, keeps its record.
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: false }], opts())
        // The user reuses the pane: /clear starts an unrelated conversation.
        transcript("sess-c", bash("npm test", T0 + 9000))
        h.sessions["t1"] = { cliSessionId: "sess-c", cwd, agentId: "claude", updatedAt: T0 + 9000 }
        await tick()
        expect(pushes).toHaveLength(1)
        // Its own transcript still tails while the session is live.
        appendFileSync(join(dir, "sess-a.jsonl"), edit("c.ts", T0 + 10_000))
        await tick()
        expect(pushes).toHaveLength(2)
        expect(pushes[1][1].edits).toBe(3)
        expect(pushes[1][1].commands).toBe(0)
    })

    it("after a restart, a filed card does not claim a transcript a /clear started", async () => {
        // The restart: a fresh watcher (no in-memory file for the card), a card
        // that is filed (outside Doing), and the pane's agent has since run
        // /clear, so the folder holds a transcript started after dispatch and
        // the hook entry points at it.
        transcript("sess-old", edit("a.ts", T0 + 1000))
        const fresh = transcript("sess-new", bash("npm test", T0 + 9000))
        fs.utimesSync(fresh, new Date(T0 + 9000), new Date(T0 + 9000))
        h.sessions["t1"] = { cliSessionId: "sess-new", cwd, agentId: "claude", updatedAt: T0 + 9000 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: false }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
        // The same card back in Doing resolves as before (via the hook entry).
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(1)
        expect(pushes[0][1].commands).toBe(1)
        expect(pushes[0][1].edits).toBe(0)
    })

    it("after a restart, a filed card is not given the sole new transcript by the fallback", async () => {
        // sess-old started before dispatch, so sess-new is the ONLY candidate:
        // a fallback that still served filed cards would claim it. No hook entry.
        const old = transcript("sess-old", edit("a.ts", T0 - 1000))
        fs.utimesSync(old, new Date(T0 + 2000), new Date(T0 + 2000))
        const fresh = transcript("sess-new", bash("npm test", T0 + 9000))
        fs.utimesSync(fresh, new Date(T0 + 9000), new Date(T0 + 9000))
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: false }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(1)
        expect(pushes[0][1].commands).toBe(1)
    })

    it("fallback: a transcript started before dispatch but written after it is not claimed", async () => {
        // An ordinary Claude tab in the same project, older than the card.
        const other = transcript("sess-other", edit("mine.ts", T0 - 60_000) + edit("still.ts", T0 + 2_000))
        fs.utimesSync(other, new Date(T0 + 5_000), new Date(T0 + 5_000))
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
    })

    it("fallback: with no timestamped line in its head, a transcript's birth time decides", async () => {
        const head = JSON.stringify({ type: "mode", mode: "normal" }) + "\n"
        const born = Date.now()
        const f = transcript("sess-new", head)
        const later = new Date(born + 3_600_000)
        fs.utimesSync(f, later, later)
        // Dispatched after the file was born: not this card's.
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: born + 60_000, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
        // Dispatched before it was born: claimed.
        setWatchList([{ cardId: "c2", termId: "t2", cwd, dispatchedAt: born - 60_000, doing: true }], opts())
        await tick()
        expect(pushes.map((p) => p[0])).toEqual(["c2"])
    })

    it("ignores entries timestamped before dispatchedAt", async () => {
        transcript("sess-a", edit("old.ts", T0 - 1000) + edit("new.ts", T0 + 1000))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes[0][1].edits).toBe(1)
    })

    it("handles a multi-byte character split across reads", async () => {
        const line = edit("ünïcödé.ts")
        const bytes = Buffer.from(line)
        const cut = bytes.indexOf(Buffer.from("ü")) + 1 // inside the two-byte ü
        const f = join(dir, "sess-a.jsonl")
        writeFileSync(f, bytes.subarray(0, cut))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        appendFileSync(f, bytes.subarray(cut))
        await tick()
        expect(pushes.at(-1)?.[1].lastAction).toBe("Editing ünïcödé.ts")
    })
})

// Exploit tests from the 2026-12-16 security review. Each was failing before
// the fix in main/boardActivity.ts it names.
describe("board activity watcher: hostile inputs", () => {
    it("refuses a project folder that is a junction (no admin needed) to a folder outside root", async () => {
        // Any process in an agent pane can plant this: a folder under
        // ~/.claude/projects that points somewhere else.
        const outside = mkdtempSync(join(tmpdir(), "bact-junc-"))
        writeFileSync(join(outside, "sess-x.jsonl"), edit("D:\\elsewhere\\secret-name.ts"))
        const jcwd = "D:\\work\\linked"
        try {
            symlinkSync(outside, join(root, encodeProjectDir(jcwd)), "junction")
        } catch {
            return // non-Windows without symlink rights: covered by the dir-symlink branch
        }
        h.sessions["t1"] = { cliSessionId: "sess-x", cwd: jcwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd: jcwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
    })

    it("refuses a junction folder on the fallback path too", async () => {
        const outside = mkdtempSync(join(tmpdir(), "bact-junc-"))
        const f = join(outside, "sess-y.jsonl")
        writeFileSync(f, edit("x.ts"))
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        const jcwd = "D:\\work\\linked2"
        try {
            symlinkSync(outside, join(root, encodeProjectDir(jcwd)), "junction")
        } catch {
            return
        }
        setWatchList([{ cardId: "c1", termId: "t9", cwd: jcwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        expect(pushes).toHaveLength(0)
    })

    it("many cards naming one pane do not each rebuild the same transcript", async () => {
        // A renderer that repeats one termId under 50 card ids used to make
        // main read (and JSON-parse) the same transcript 50 times per rebuild.
        const f = transcript("sess-a", edit("a.ts"))
        // Pinned after dispatch, as a live agent's transcript is: the fallback's
        // mtime gate must not hide the cost (it did whenever the suite ran
        // before T0's wall-clock time).
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        let opens = 0
        const realOpen = fs.promises.open.bind(fs.promises)
        vi.spyOn(fs.promises, "open").mockImplementation(async (...args: Parameters<typeof fs.promises.open>) => {
            opens++
            return realOpen(...args)
        })
        setWatchList(
            Array.from({ length: 50 }, (_, i) => ({ cardId: "c" + i, termId: "t1", cwd, dispatchedAt: T0, doing: true })),
            opts()
        )
        await tick()
        expect(opens).toBeLessThanOrEqual(1)
        expect(new Set(pushes.map((p) => p[0])).size).toBeLessThanOrEqual(1)
    })

    it("many legitimate cards in one folder read each transcript's head once per tick", async () => {
        const f = transcript("sess-a", edit("a.ts"))
        fs.utimesSync(f, new Date(T0 + 5_000), new Date(T0 + 5_000))
        let opens = 0
        const realOpen = fs.promises.open.bind(fs.promises)
        vi.spyOn(fs.promises, "open").mockImplementation(async (...args: Parameters<typeof fs.promises.open>) => {
            opens++
            return realOpen(...args)
        })
        // 20 distinct panes with no hook entry, all falling back to the same folder.
        setWatchList(
            Array.from({ length: 20 }, (_, i) => ({ cardId: "c" + i, termId: "t" + i, cwd, dispatchedAt: T0, doing: true })),
            opts()
        )
        await tick()
        expect(opens).toBeLessThanOrEqual(1)
    })

    it("a transcript replaced by a different file is re-read from the start, not from the old offset", async () => {
        const f = transcript("sess-a", edit("a.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        const offset = fs.statSync(f).size
        // A new file whose bytes from the old offset to the newline are a whole
        // tool_use line, but which, read from byte 0, is one unparseable line.
        const injected = edit("injected.ts")
        const tmp = join(root, "swap.tmp")
        writeFileSync(tmp, "X".repeat(offset) + injected)
        renameSync(tmp, f)
        await tick()
        const last = pushes.at(-1)![1]
        expect(last.lastAction).not.toContain("injected")
    })

    it("a file that shrinks between lstat and open is not a RangeError", async () => {
        const f = transcript("sess-a", edit("a.ts"))
        h.sessions["t1"] = { cliSessionId: "sess-a", cwd, agentId: "claude", updatedAt: T0 }
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        await tick()
        appendFileSync(f, edit("b.ts"))
        const size = fs.statSync(f).size
        const realOpen = fs.promises.open.bind(fs.promises)
        vi.spyOn(fs.promises, "open").mockImplementation(async (...args: Parameters<typeof fs.promises.open>) => {
            truncateSync(f, Math.floor(size / 4)) // shrinks below the offset already read
            return realOpen(...args)
        })
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
        await tick()
        expect(warn).not.toHaveBeenCalled()
    })

    it("a watch list arriving after stopAll (quit) does not re-arm the interval", () => {
        stopAll()
        setWatchList([{ cardId: "c1", termId: "t1", cwd, dispatchedAt: T0, doing: true }], opts())
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe("parseWatchList", () => {
    const ok = { cardId: "c", termId: "t", cwd: "D:\\x", dispatchedAt: 1, doing: true }
    it("accepts a well-formed list", () => {
        expect(parseWatchList([ok])).toEqual([ok])
    })
    it("rejects non-arrays, oversize lists and malformed entries", () => {
        expect(parseWatchList(null)).toBeNull()
        expect(parseWatchList({ length: 1, 0: ok })).toBeNull()
        expect(parseWatchList(Array.from({ length: 201 }, () => ok))).toBeNull()
        expect(parseWatchList([{ ...ok, dispatchedAt: Infinity }])).toBeNull()
        expect(parseWatchList([{ ...ok, dispatchedAt: "1" }])).toBeNull()
        expect(parseWatchList([{ ...ok, cwd: "x".repeat(4097) }])).toBeNull()
        expect(parseWatchList([{ ...ok, cardId: 3 }])).toBeNull()
        expect(parseWatchList([{ ...ok, doing: "yes" }])).toBeNull()
        expect(parseWatchList([{ cardId: "c", termId: "t", cwd: "D:\\x", dispatchedAt: 1 }])).toBeNull()
        expect(parseWatchList([null])).toBeNull()
    })
    it("copies only the known fields", () => {
        const out = parseWatchList([{ ...ok, extra: "x", __proto__: { evil: 1 } }])
        expect(out).toEqual([ok])
        expect(Object.keys(out![0]).sort()).toEqual(["cardId", "cwd", "dispatchedAt", "doing", "termId"])
    })
})
