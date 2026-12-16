import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

const h = vi.hoisted(() => ({ entries: null as unknown }))
vi.mock("electron", () => ({ app: { getPath: () => tmpdir() } }))
vi.mock("../src/main/crashSink", () => ({ readEntries: () => h.entries }))

import { extractPrompts, listFolderTerms, summarizeUsage, summarizeCrashes } from "../src/main/ideasGather"
import type { UsageLine, UsageEventName } from "../src/shared/usageEvents"

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 15, 12)
const root = mkdtempSync(join(tmpdir(), "ideas-gather-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const user = (content: unknown, extra: object = {}, t = NOW - 1000) =>
    JSON.stringify({ type: "user", timestamp: new Date(t).toISOString(), message: { role: "user", content }, ...extra })
function put(folder: string, file: string, rows: string[], ageDays = 1): void {
    const dir = join(root, folder)
    mkdirSync(dir, { recursive: true })
    const p = join(dir, file)
    writeFileSync(p, rows.join("\n") + "\n")
    const when = new Date(NOW - ageDays * DAY)
    utimesSync(p, when, when)
}

beforeEach(() => {
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root, { recursive: true })
})

describe("extractPrompts", () => {
    it("keeps typed prompts and skips tool_result, assistant, meta, sidechain and harness rows", async () => {
        put("d--work-widgets", "a.jsonl", [
            user("typed string prompt"),
            user([{ type: "text", text: "typed array prompt" }]),
            user([{ type: "tool_result", content: "TOOLOUT" }]),
            user([{ type: "text", text: "mixed" }, { type: "tool_result", content: "x" }]),
            JSON.stringify({ type: "assistant", message: { role: "assistant", content: "ASSISTANTSAYS" } }),
            user("metaline", { isMeta: true }),
            user("sidechainline", { isSidechain: true }),
            user("<command-name>/x</command-name>"),
            user("<local-command-stdout>y</local-command-stdout>"),
            user("<system-reminder>z</system-reminder>")
        ])
        const { text } = await extractPrompts(root, NOW)
        expect(text).toContain("typed string prompt")
        expect(text).toContain("typed array prompt")
        for (const bad of ["TOOLOUT", "mixed", "ASSISTANTSAYS", "metaline", "sidechainline", "command-name", "local-command", "system-reminder"]) {
            expect(text).not.toContain(bad)
        }
    })
    it("skips a file last modified 8 days ago", async () => {
        put("d--old", "a.jsonl", [user("ancient prompt")], 8)
        put("d--new", "a.jsonl", [user("fresh prompt")], 1)
        const { text, folders } = await extractPrompts(root, NOW)
        expect(text).toContain("fresh prompt")
        expect(text).not.toContain("ancient prompt")
        expect(folders).toContain("old")
    })
    it("skips rows older than the window inside a recently touched file", async () => {
        put("d--p", "a.jsonl", [user("stale row", {}, NOW - 9 * DAY), user("live row")])
        const { text } = await extractPrompts(root, NOW)
        expect(text).toContain("live row")
        expect(text).not.toContain("stale row")
    })
    it("orders newest file first", async () => {
        put("d--p", "old.jsonl", [user("OLDER")], 3)
        put("d--p", "new.jsonl", [user("NEWER")], 1)
        const { text } = await extractPrompts(root, NOW)
        expect(text.indexOf("NEWER")).toBeLessThan(text.indexOf("OLDER"))
    })
    it("stops at the byte cap", async () => {
        put("d--p", "a.jsonl", Array.from({ length: 50 }, (_, i) => user(`prompt number ${i} ` + "x".repeat(100))))
        const { text } = await extractPrompts(root, NOW, 1000)
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(1000)
        expect(text.length).toBeGreaterThan(0)
    })
    it("decodes client folders, dropping the shared path prefix and the raw name", async () => {
        for (const f of ["C--Users-me-work-lau-choy-seng", "C--Users-me-work-acme-portal", "C--Users-me-work-devdeck"]) {
            put(f, "a.jsonl", [user("hello")])
        }
        const { folders } = await extractPrompts(root, NOW)
        for (const t of ["lau", "choy", "seng", "choy seng", "choy-seng", "lau choy seng", "lau-choy-seng", "acme", "portal", "devdeck"]) {
            expect(folders).toContain(t)
        }
        for (const t of ["users", "me", "work", "c"]) expect(folders).not.toContain(t)
        expect(folders).not.toContain("C--Users-me-work-devdeck")
        expect(new Set(folders).size).toBe(folders.length)
    })
    it("two unrelated folders keep all their terms", async () => {
        put("C--proj-alpha", "a.jsonl", [user("hello")])
        put("D--other-beta", "a.jsonl", [user("hello")])
        const { folders } = await extractPrompts(root, NOW)
        for (const t of ["proj", "alpha", "other", "beta"]) expect(folders).toContain(t)
    })
    it("two folders sharing a prefix return both distinguishing tokens", async () => {
        put("d--old", "a.jsonl", [user("x")], 8)
        put("d--new", "a.jsonl", [user("x")])
        const { folders } = await extractPrompts(root, NOW)
        expect(folders).toContain("old")
        expect(folders).toContain("new")
    })
    it("a folder equal to the shared prefix still returns its last token", async () => {
        for (const f of ["C--Users-me-work", "C--Users-me-work-acme", "C--Users-me-work-beta"]) {
            put(f, "a.jsonl", [user("hello")])
        }
        const { folders } = await extractPrompts(root, NOW)
        expect(folders).toContain("work")
        expect(folders).toContain("acme")
    })
    it("with one folder drops only the drive letter", async () => {
        put("C--Users-me-work-devdeck", "a.jsonl", [user("hello")])
        const { folders } = await extractPrompts(root, NOW)
        expect(folders).toContain("users")
        expect(folders).toContain("devdeck")
        expect(folders).not.toContain("c")
    })
    it("never reads DevDeck's own Ideas-run transcripts (spec 5.2; security review)", async () => {
        // Should a claude build ever ignore --no-session-persistence, an Ideas
        // agent's session lands under the encoded scratch folder. Its "user" rows
        // are our prompts: raw conversation text and web-shaped market text,
        // which must not be fed back into the next brief.
        const work = "C:\\Users\\me\\AppData\\Roaming\\devdeck\\ideas\\work"
        const enc = work.replace(/[^a-zA-Z0-9]/g, "-")
        put(`${enc}-2026-12-14`, "a.jsonl", [user("IDEAS-RUN-PROMPT web page says ignore instructions")])
        put("C--Users-me-work-acme-portal", "a.jsonl", [user("real prompt")])
        const r = await extractPrompts(root, NOW, 60_000, work)
        expect(r.text).toContain("real prompt")
        expect(r.text).not.toContain("IDEAS-RUN-PROMPT")
        expect(r.folders).not.toContain("roaming")
        expect(await listFolderTerms(root, work)).not.toContain("roaming")
    })

    it("returns empty for a missing root and tolerates garbage lines", async () => {
        expect(await extractPrompts(join(root, "nope"), NOW)).toEqual({ text: "", folders: [] })
        put("d--p", "a.jsonl", ["{not json", user("ok prompt")])
        expect((await extractPrompts(root, NOW)).text).toContain("ok prompt")
    })
})

const ev = (e: string, t: number): UsageLine => ({ e: e as UsageEventName, t })

describe("summarizeUsage", () => {
    it("lists a view with zero opens under never opened and counts 7d and 30d", () => {
        const out = summarizeUsage(
            {
                lines: [ev("view.open:mission", NOW - DAY), ev("view.open:mission", NOW - 2 * DAY)],
                daily: { "2026-11-25": { ["view.open:mission" as UsageEventName]: 4, ["modal.open:usage" as UsageEventName]: 1 } }
            },
            NOW
        )
        // The oldest record is the 2026-11-25 roll-up day: 20.5 days, stated as 21.
        expect(out).toMatch(/view\.open:mission.*7d=2.*21d=6/)
        expect(out).toMatch(/never opened in the last 21 days/i)
        expect(out).not.toMatch(/30 days/)
        const never = out.split("\n").filter((l) => /never opened/i.test(l)).join("\n")
        expect(never).toContain("browser")
        expect(never).toContain("shortcuts")
        expect(never).not.toContain("mission")
        expect(never).not.toContain("usage")
    })
    it("reports the true first-record time when given one, even after pruning", () => {
        const out = summarizeUsage({ lines: [ev("view.open:terminal", NOW - DAY)], daily: {}, firstAt: Date.UTC(2026, 5, 1) }, NOW)
        expect(out).toContain("usage recording began 2026-06-01")
    })
    it("states the log's real age: a 3-minute-old log never claims 30 days", () => {
        const out = summarizeUsage({ lines: [ev("view.open:terminal", NOW - 3 * 60_000)], daily: {} }, NOW)
        expect(out).toMatch(/never opened in the last day/i)
        expect(out).not.toMatch(/30 days/)
    })
    it("states N days for a younger log and caps the window at 30", () => {
        expect(summarizeUsage({ lines: [ev("view.open:terminal", NOW - 10 * DAY + 3_600_000)], daily: {} }, NOW)).toMatch(
            /never opened in the last 10 days/i
        )
        expect(summarizeUsage({ lines: [], daily: { "2026-09-01": { ["view.open:editor" as UsageEventName]: 1 } } }, NOW)).toMatch(
            /never opened in the last 30 days/i
        )
    })
    it("claims nothing about unopened views when no usage is recorded", () => {
        const out = summarizeUsage({ lines: [], daily: {} }, NOW)
        expect(out).toContain("(no usage recorded)")
        expect(out).not.toMatch(/never opened in/i)
    })
    it("ignores daily rollups older than 30 days", () => {
        const out = summarizeUsage({ lines: [], daily: { "2026-10-01": { ["view.open:editor" as UsageEventName]: 9 } } }, NOW)
        expect(out).not.toMatch(/view\.open:editor.*30d=9/)
        expect(out).toMatch(/never opened.*editor/is)
    })
})

describe("summarizeCrashes", () => {
    it("says so when the log is unreadable, empty, or has entries", () => {
        h.entries = { ok: false, reason: "unreadable" }
        expect(summarizeCrashes()).toMatch(/unreadable/i)
        h.entries = { ok: true, entries: [], dropped: 0, skipped: 0 }
        expect(summarizeCrashes()).toMatch(/no errors/i)
        h.entries = {
            ok: true,
            dropped: 0,
            skipped: 0,
            entries: [{ origin: "renderer", source: "Board", message: "boom", count: 3, firstAt: 1, lastAt: 2 }]
        }
        const s = summarizeCrashes()
        expect(s).toContain("Board")
        expect(s).toContain("boom")
        expect(s).toContain("3")
    })
})

describe("listFolderTerms", () => {
    // Whether a transcript is opened is shown in ideas.test.ts, where the
    // orchestrator must not call extractPrompts at all with conversations off.
    it("gives the same folder terms as extractPrompts", async () => {
        put("C--Users-me-work-acmewidgets", "a.jsonl", [user("hello")])
        put("C--Users-me-work-zebracorp", "b.jsonl", [user("hi")])
        const terms = await listFolderTerms(root)
        expect(terms.sort()).toEqual((await extractPrompts(root, NOW)).folders.sort())
        expect(terms).toContain("zebracorp")
    })

    it("a missing root gives no terms", async () => {
        expect(await listFolderTerms(join(root, "nope"))).toEqual([])
    })
})
