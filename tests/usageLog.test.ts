import { describe, it, expect, vi, beforeEach } from "vitest"
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, statSync } from "fs"
import { join } from "path"

// Mock Electron with a temp userData dir so the store lands somewhere real.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path")
    return { dir: fs.mkdtempSync(path.join(os.tmpdir(), "usage-")) }
})
vi.mock("electron", () => ({
    app: { getPath: () => h.dir }
}))

import { track, rollUp, readUsage, clearUsage, resetUsageForTest, usageBeganAt, MAX_EVENTS_BYTES } from "../src/main/usageLog"
import { USAGE_EVENTS, isUsageEvent } from "../src/shared/usageEvents"

const events = join(h.dir, "usage-events.jsonl")
const daily = join(h.dir, "usage-daily.json")
const first = join(h.dir, "usage-first.json")
const DAY = 86_400_000

beforeEach(() => {
    rmSync(events, { recursive: true, force: true })
    rmSync(daily, { recursive: true, force: true })
    rmSync(first, { recursive: true, force: true })
    resetUsageForTest()
})

describe("allow-list", () => {
    it("is exact-match, with no duplicates", () => {
        expect(new Set(USAGE_EVENTS).size).toBe(USAGE_EVENTS.length)
        expect(isUsageEvent("view.open:tasks")).toBe(true)
        expect(isUsageEvent("view.open:tasks ")).toBe(false)
        expect(isUsageEvent("modal.open:ideas")).toBe(true)
        expect(isUsageEvent(42)).toBe(false)
        expect(isUsageEvent(undefined)).toBe(false)
    })
})

describe("track", () => {
    it("drops names outside the allow-list", () => {
        expect(track("view.open:../../x")).toBe(false)
        expect(readUsage().lines).toHaveLength(0)
        expect(existsSync(events)).toBe(false)
    })

    it("appends an allowed event", () => {
        expect(track("view.open:tasks", undefined, 1000)).toBe(true)
        expect(readUsage().lines[0]).toEqual({ e: "view.open:tasks", t: 1000 })
    })

    it("keeps a valid n", () => {
        expect(track("op.slow:startup", 4200, 1000)).toBe(true)
        expect(readUsage().lines[0]).toEqual({ e: "op.slow:startup", t: 1000, n: 4200 })
    })

    it("drops a non-finite or out-of-range n", () => {
        expect(track("op.slow:startup", "9")).toBe(false)
        expect(track("op.slow:startup", NaN)).toBe(false)
        expect(track("op.slow:startup", Infinity)).toBe(false)
        expect(track("op.slow:startup", -1)).toBe(false)
        expect(track("op.slow:startup", 10_000_001)).toBe(false)
        expect(readUsage().lines).toHaveLength(0)
    })

    it("rate-limits past 60 in 10s, and recovers in the next window", () => {
        for (let i = 0; i < 61; i++) track("view.open:tasks", undefined, 5000)
        expect(readUsage().lines).toHaveLength(60)
        expect(track("view.open:tasks", undefined, 5000 + 10_000)).toBe(true)
        expect(readUsage().lines).toHaveLength(61)
    })

    it("does not spend rate budget on a dropped name", () => {
        for (let i = 0; i < 100; i++) track("nope", undefined, 5000)
        expect(track("view.open:tasks", undefined, 5000)).toBe(true)
    })

    it("terminates a torn tail instead of appending onto it", () => {
        writeFileSync(events, '{"e":"view.open:tasks","t":1}\n{"e":"view.op')
        expect(track("view.open:mission", undefined, 2)).toBe(true)
        const lines = readUsage().lines
        expect(lines.map((l) => l.e)).toEqual(["view.open:tasks", "view.open:mission"])
    })
})

// Security review (Task 11): what a compromised or looping renderer can do with
// usageLog:track, which takes any structured-clone value as name and n.
describe("track: allow-list bypass attempts", () => {
    it("refuses look-alike, prototype and non-string names", () => {
        const attempts: unknown[] = [
            "__proto__",
            "constructor",
            "hasOwnProperty",
            "toString",
            "VIEW.OPEN:TASKS",
            "view.open:tasks\u0000",
            "view.open:tasks\n",
            "view.open\uff1atasks",
            "view.open:tasks\u200b",
            "palette.run:proj:client-acme",
            "palette.run:new:my-agent",
            "modal.open:__proto__",
            new String("view.open:tasks"),
            ["view.open:tasks"],
            { toString: () => "view.open:tasks" },
            Symbol.for("view.open:tasks"),
            null
        ]
        for (const name of attempts) expect(track(name, undefined, 1000), String(typeof name === "symbol" ? "symbol" : name)).toBe(false)
        expect(existsSync(events)).toBe(false)
    })

    it("refuses an n that is not a plain bounded number", () => {
        for (const n of [new Number(5), "5", true, [5], { valueOf: () => 5 }, 1n, -0.000001]) {
            expect(track("op.slow:startup", n, 1000)).toBe(false)
        }
        expect(existsSync(events)).toBe(false)
    })

    it("a flood cannot grow the file past its cap", () => {
        // A planted file at the cap stands in for a week of 60-per-10s flooding
        // (~25 MB a day uncapped), which every gather and launch would read whole.
        writeFileSync(events, "x".repeat(MAX_EVENTS_BYTES - 10) + "\n")
        const before = statSync(events).size
        expect(track("view.open:tasks", undefined, 1000)).toBe(false)
        expect(statSync(events).size).toBe(before)
        // Clearing the log makes it writable again.
        clearUsage()
        expect(track("view.open:tasks", undefined, 1000)).toBe(true)
    })

    it("a clock set backwards does not wedge the rate limiter shut", () => {
        for (let i = 0; i < 60; i++) track("view.open:tasks", undefined, 10_000_000)
        expect(track("view.open:tasks", undefined, 10_000_000)).toBe(false)
        // The wall clock moves back an hour: a new window, not 'still in the old one'.
        expect(track("view.open:tasks", undefined, 10_000_000 - 3_600_000)).toBe(true)
    })
})

describe("readUsage", () => {
    it("skips torn and planted lines", () => {
        writeFileSync(
            events,
            [
                '{"e":"view.open:tasks","t":1}',
                "not json",
                '{"e":"../../etc/passwd","t":2}',
                '{"e":"view.open:tasks","t":"x"}',
                '{"e":"op.slow:search","t":3,"n":-5}',
                ""
            ].join("\n")
        )
        expect(readUsage().lines).toEqual([{ e: "view.open:tasks", t: 1 }])
    })
})

describe("rollUp", () => {
    it("ignores lines whose t is outside the Date range instead of throwing", () => {
        writeFileSync(
            events,
            '{"e":"view.open:tasks","t":-1e20}\n{"e":"view.open:tasks","t":1e20}\n{"e":"view.open:tasks","t":5}\n'
        )
        expect(readUsage().lines).toEqual([{ e: "view.open:tasks", t: 5 }])
        expect(() => rollUp(Date.UTC(2026, 11, 15))).not.toThrow()
        expect(readUsage().lines).toEqual([]) // t=5 is folded, then pruned as older than 90 days
    })

    it("folds lines older than 7 days into daily counts and keeps the recent ones", () => {
        const now = Date.UTC(2026, 11, 15, 12)
        const old = Date.UTC(2026, 11, 1, 3)
        track("view.open:tasks", undefined, old)
        track("view.open:tasks", undefined, old + 1000)
        track("view.open:mission", undefined, old + 2000)
        track("view.open:tasks", undefined, now - DAY)
        rollUp(now)
        const u = readUsage(now)
        expect(u.lines).toHaveLength(1)
        expect(u.lines[0].t).toBe(now - DAY)
        expect(u.daily["2026-12-01"]).toEqual({ "view.open:tasks": 2, "view.open:mission": 1 })
    })

    it("is additive across runs on the same day", () => {
        const now = Date.UTC(2026, 11, 15, 12)
        const old = Date.UTC(2026, 11, 1, 3)
        track("view.open:tasks", undefined, old)
        rollUp(now)
        track("view.open:tasks", undefined, old + 5000)
        resetUsageForTest()
        rollUp(now)
        expect(readUsage(now).daily["2026-12-01"]).toEqual({ "view.open:tasks": 2 })
    })

    it("keeps 90 days of daily counts and drops older days", () => {
        const now = Date.UTC(2026, 11, 15, 12)
        writeFileSync(
            daily,
            JSON.stringify({
                "2026-01-01": { "view.open:tasks": 9 },
                "2026-10-20": { "view.open:tasks": 4 }
            })
        )
        rollUp(now)
        const d = readUsage(now).daily
        expect(d["2026-01-01"]).toBeUndefined()
        expect(d["2026-10-20"]).toEqual({ "view.open:tasks": 4 })
    })

    it("never writes over a jsonl it could not read", () => {
        // A directory at the path: exists, cannot be read as a file (EISDIR, not ENOENT).
        mkdirSync(events)
        const err = vi.spyOn(console, "error").mockImplementation(() => {})
        rollUp(Date.UTC(2026, 11, 15))
        expect(existsSync(events)).toBe(true)
        expect(statSync(events).isDirectory()).toBe(true)
        expect(existsSync(daily)).toBe(false)
        err.mockRestore()
    })

    it("never writes over a daily file it could not parse", () => {
        const now = Date.UTC(2026, 11, 15, 12)
        track("view.open:tasks", undefined, Date.UTC(2026, 11, 1))
        writeFileSync(daily, "{ torn")
        const err = vi.spyOn(console, "error").mockImplementation(() => {})
        rollUp(now)
        err.mockRestore()
        expect(readFileSync(daily, "utf8")).toBe("{ torn")
        // The jsonl must be untouched too: folding without saving the fold loses counts.
        expect(readUsage(now).lines).toHaveLength(1)
    })
})

describe("clearUsage", () => {
    it("removes both files and the log works again", () => {
        track("view.open:tasks", undefined, 1)
        writeFileSync(daily, "{}")
        clearUsage()
        expect(existsSync(events)).toBe(false)
        expect(existsSync(daily)).toBe(false)
        expect(track("view.open:tasks", undefined, 2)).toBe(true)
    })
})


describe("the true first-record time", () => {
    it("is written once, by the first accepted event, and survives roll-up pruning", () => {
        const t0 = Date.UTC(2026, 0, 5, 12)
        expect(track("view.open:tasks", undefined, t0)).toBe(true)
        track("view.open:tasks", undefined, t0 + 1000)
        expect(JSON.parse(readFileSync(first, "utf8")).firstAt).toBe(t0)
        // 200 days on, the first record has been rolled up and then pruned away.
        rollUp(t0 + 200 * DAY)
        const u = readUsage()
        expect(u.lines.length).toBe(0)
        expect(Object.keys(u.daily).length).toBe(0)
        expect(usageBeganAt(u)).toBe(t0)
    })
    it("is not overwritten by a later process", () => {
        track("view.open:tasks", undefined, 5_000_000)
        resetUsageForTest()
        track("view.open:tasks", undefined, 9_000_000)
        expect(usageBeganAt(readUsage())).toBe(5_000_000)
    })
    it("an old install with records and no marker gets the oldest record, not now", () => {
        const old = Date.UTC(2026, 0, 1, 8)
        writeFileSync(events, JSON.stringify({ e: "view.open:tasks", t: old }) + "\n")
        expect(usageBeganAt(readUsage())).toBe(old)
        track("view.open:tasks", undefined, old + 40 * DAY)
        expect(JSON.parse(readFileSync(first, "utf8")).firstAt).toBe(old)
    })
    it("a later process leaves an existing marker alone, even one older than every record", () => {
        // 1000 predates every line on disk: a rewrite on each start would
        // replace it with the oldest line instead.
        writeFileSync(first, JSON.stringify({ firstAt: 1000 }))
        const before = readFileSync(first, "utf8")
        track("view.open:tasks", undefined, 9_000_000)
        expect(readFileSync(first, "utf8")).toBe(before)
        expect(usageBeganAt(readUsage())).toBe(1000)
    })
    // Behaviour only: a write onto a directory fails and is swallowed either way, so this does
    // not prove the "unreadable" guard; it pins that recording survives and falls back.
    it("keeps recording and falls back to the oldest record when a directory sits at the marker path", () => {
        mkdirSync(first)
        expect(track("view.open:tasks", undefined, 7_000_000)).toBe(true)
        expect(statSync(first).isDirectory()).toBe(true)
        expect(usageBeganAt(readUsage())).toBe(7_000_000)
    })
    it("falls back to the oldest record when the marker is unparseable, and never rewrites it", () => {
        writeFileSync(first, "{not json")
        track("view.open:tasks", undefined, 7_000_000)
        expect(readFileSync(first, "utf8")).toBe("{not json")
        expect(usageBeganAt(readUsage())).toBe(7_000_000)
    })
    it("is undefined with nothing recorded, and clearUsage forgets it", () => {
        expect(usageBeganAt(readUsage())).toBeUndefined()
        track("view.open:tasks", undefined, 7_000_000)
        clearUsage()
        expect(existsSync(first)).toBe(false)
        expect(usageBeganAt(readUsage())).toBeUndefined()
    })
})
