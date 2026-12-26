import { describe, it, expect, vi, beforeEach } from "vitest"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

const h = vi.hoisted(() => ({ dir: "" }))
vi.mock("electron", () => ({ app: { getPath: () => h.dir } }))

import * as sb from "../src/main/scrollback"
import { SCROLLBACK_MAX_BYTES } from "../src/shared/scrollback"

const ID = "3f2b9c1e-8d4a-4f6b-9a7e-1c2d3e4f5a6b"
const ID2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

beforeEach(() => {
    h.dir = mkdtempSync(join(tmpdir(), "scrollback-"))
    // Module state survives between tests; start each from nothing held.
    sb.prune([])
})

const files = (): string[] => {
    try {
        return readdirSync(sb.scrollbackDir()).sort()
    } catch {
        return []
    }
}

describe("scrollback store", () => {
    it("holds a snapshot in memory until flushed, then writes one file per pane", () => {
        expect(sb.put(ID, "hello")).toBe(true)
        expect(files()).toEqual([])
        const r = sb.flushSync()
        expect(r.files).toBe(1)
        expect(r.bytes).toBe(5)
        expect(files()).toEqual([`${ID}.txt`])
        expect(readFileSync(join(sb.scrollbackDir(), `${ID}.txt`), "utf8")).toBe("hello")
    })

    // audit2 TERMINAL-14: a 20 s write interval was what a crash lost.
    it("writes a held snapshot to disk on its own within a few seconds", () => {
        vi.useFakeTimers()
        try {
            sb.flushSync() // no timer left over from an earlier test
            sb.put(ID, "settled output")
            expect(files()).toEqual([])
            expect(sb.FLUSH_MS).toBeLessThanOrEqual(5_000)
            vi.advanceTimersByTime(sb.FLUSH_MS)
            expect(files()).toEqual([`${ID}.txt`])
        } finally {
            vi.useRealTimers()
        }
    })

    // audit2 QA: a hard kill 3 s after the last output lost it, because the
    // renderer's settle wait, its tick and main's write delay added up to ~5 s.
    it("bounds what a hard kill loses well under 3 s after the last output", async () => {
        const { CAPTURE_QUIET_MS, CAPTURE_TICK_MS } = await import("../src/shared/scrollback")
        // Leaves ~1 s of headroom for the off-screen serialize and the IPC hop.
        expect(CAPTURE_QUIET_MS + CAPTURE_TICK_MS + sb.FLUSH_MS).toBeLessThanOrEqual(2_000)
    })

    it("keeps only the newest snapshot per pane", () => {
        sb.put(ID, "one")
        sb.put(ID, "two")
        expect(sb.flushSync().files).toBe(1)
        expect(sb.read(ID)).toEqual({ kind: "text", text: "two" })
    })

    it("reads a held snapshot before it reaches disk", () => {
        sb.put(ID, "held")
        expect(sb.read(ID)).toEqual({ kind: "text", text: "held" })
    })

    it("answers none, text and unreadable as three different states", () => {
        expect(sb.read(ID)).toEqual({ kind: "none" })
        sb.put(ID, "x")
        sb.flushSync()
        expect(sb.read(ID)).toEqual({ kind: "text", text: "x" })
        // A folder where the file should be: exists, cannot be read as text.
        mkdirSync(join(sb.scrollbackDir(), `${ID2}.txt`))
        expect(sb.read(ID2)).toEqual({ kind: "unreadable" })
    })

    it("refuses a file larger than anything it would have written", () => {
        mkdirSync(sb.scrollbackDir(), { recursive: true })
        writeFileSync(join(sb.scrollbackDir(), `${ID}.txt`), "x".repeat(SCROLLBACK_MAX_BYTES * 2 + 1))
        expect(sb.read(ID)).toEqual({ kind: "unreadable" })
    })

    it("refuses bad ids, non-strings and oversized snapshots", () => {
        expect(sb.put("../escape", "x")).toBe(false)
        expect(sb.put("..\\escape", "x")).toBe(false)
        expect(sb.put(ID, 42)).toBe(false)
        expect(sb.put(ID, "x".repeat(SCROLLBACK_MAX_BYTES + 1))).toBe(false)
        // Multi-byte text is measured in bytes, not characters.
        expect(sb.put(ID, "€".repeat(Math.floor(SCROLLBACK_MAX_BYTES / 3) + 1))).toBe(false)
        sb.flushSync()
        expect(files()).toEqual([])
        expect(existsSync(join(h.dir, "escape.txt"))).toBe(false)
        expect(sb.read("../../etc/passwd")).toEqual({ kind: "none" })
    })

    it("removes a closed pane's output, held and on disk", () => {
        sb.put(ID, "a")
        sb.flushSync()
        sb.put(ID, "b") // held, not yet written
        sb.remove(ID)
        sb.flushSync()
        expect(files()).toEqual([])
        expect(sb.read(ID)).toEqual({ kind: "none" })
    })

    it("treats an empty snapshot as nothing to keep", () => {
        sb.put(ID, "a")
        sb.flushSync()
        sb.put(ID, "")
        sb.flushSync()
        expect(files()).toEqual([])
    })

    it("prunes panes that are no longer in the workspace, and stray temp files", () => {
        sb.put(ID, "a")
        sb.put(ID2, "b")
        sb.flushSync()
        writeFileSync(join(sb.scrollbackDir(), `${ID}.txt.123.abcd.tmp`), "partial")
        writeFileSync(join(sb.scrollbackDir(), "notes.md"), "not ours")
        expect(sb.prune([ID])).toBe(2)
        expect(files()).toEqual([`${ID}.txt`, "notes.md"])
    })

    it("refuses a malformed keep-list instead of reading it as delete-everything", () => {
        sb.put(ID, "a")
        sb.flushSync()
        expect(sb.prune(undefined)).toBe(0)
        expect(sb.prune("x")).toBe(0)
        expect(sb.prune([ID, 7])).toBe(0)
        expect(files()).toEqual([`${ID}.txt`])
    })

    it("clearAll deletes everything, including what is only held", () => {
        sb.put(ID, "a")
        sb.flushSync()
        sb.put(ID2, "b")
        sb.clearAll()
        sb.flushSync()
        expect(files()).toEqual([])
    })

    it("writes owner-only on POSIX", () => {
        if (process.platform === "win32") return
        sb.put(ID, "secret")
        sb.flushSync()
        expect(statSync(join(sb.scrollbackDir(), `${ID}.txt`)).mode & 0o077).toBe(0)
    })
})
