import { describe, it, expect } from "vitest"
import { emptyActivity, feedActivity, isActivitySummary } from "../src/shared/boardActivity"
import { foldUsageRow, emptyUsage, formatTokens, isCardUsage, sumUsage, SEEN_MAX, type CountedMessage } from "../src/shared/cardUsage"
import { costOf, priceFor } from "../src/shared/pricing"

const T0 = Date.parse("2026-12-16T10:00:00.000Z")
const iso = (ms: number): string => new Date(ms).toISOString()

/** A Claude Code assistant row as it appears in a real transcript. */
function row(o: {
    id?: string
    req?: string
    model?: string
    at?: number
    input?: number
    output?: number
    cr?: number
    cc?: number
    content?: unknown[]
}): string {
    return JSON.stringify({
        type: "assistant",
        timestamp: iso(o.at ?? T0 + 1000),
        requestId: o.req ?? `req_${o.id ?? "x"}`,
        uuid: `u-${Math.random()}`,
        message: {
            id: o.id ?? "msg_x",
            model: o.model ?? "claude-opus-5-5",
            role: "assistant",
            content: o.content ?? [{ type: "text", text: "Looking at the board." }],
            usage: {
                input_tokens: o.input ?? 0,
                output_tokens: o.output ?? 0,
                cache_read_input_tokens: o.cr ?? 0,
                cache_creation_input_tokens: o.cc ?? 0,
                service_tier: "standard"
            }
        }
    })
}
const feed = (lines: string[], since = T0) => feedActivity(emptyActivity(), lines.join("\n") + "\n", since)

describe("card usage from transcript lines", () => {
    it("counts every token class, including cache read and cache write", () => {
        const s = feed([row({ id: "m1", input: 10, output: 200, cr: 50_000, cc: 3_000 })])
        expect(s.summary.usage).toMatchObject({ input: 10, output: 200, cacheRead: 50_000, cacheCreate: 3_000 })
        // Opus 5.5: $4 in, $20 out, $0.20 cache read, $5 cache write per Mtok.
        const want = (10 * 4 + 200 * 20 + 50_000 * 0.2 + 3_000 * 5) / 1_000_000
        expect(s.summary.usage!.cost).toBeCloseTo(want, 10)
    })

    it("folds a streamed message's repeated rows instead of counting each line", () => {
        // One message written as three content-block rows, each repeating the
        // cumulative usage; the last is the most complete.
        const s = feed([
            row({ id: "m1", input: 5, output: 1, cr: 1000, cc: 100 }),
            row({ id: "m1", input: 5, output: 40, cr: 1000, cc: 100, content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "a.ts" } }] }),
            row({ id: "m1", input: 5, output: 90, cr: 1000, cc: 100 })
        ])
        expect(s.summary.usage).toMatchObject({ input: 5, output: 90, cacheRead: 1000, cacheCreate: 100 })
        // The tool_use on the same line still counted as activity.
        expect(s.summary.reads).toBe(1)
    })

    it("prices each message at its own model when a session uses several", () => {
        const s = feed([
            row({ id: "a", model: "claude-opus-5-5", output: 1_000_000 }),
            row({ id: "b", model: "claude-haiku-4-5", output: 1_000_000 }),
            row({ id: "c", model: "claude-opus-4-1", output: 1_000_000 })
        ])
        expect(s.summary.usage!.output).toBe(3_000_000)
        expect(s.summary.usage!.cost).toBeCloseTo(20 + 5 + 75, 6)
    })

    it("skips malformed lines, non-assistant rows and rows without output_tokens", () => {
        const s = feed([
            "{not json",
            "",
            JSON.stringify({ type: "user", timestamp: iso(T0 + 10), message: { usage: { input_tokens: 99, output_tokens: 99 } } }),
            JSON.stringify({ type: "assistant", timestamp: iso(T0 + 10), message: { id: "q", usage: { input_tokens: 7 } } }),
            JSON.stringify({ type: "assistant", timestamp: "not a date", message: { id: "r", usage: { output_tokens: 7 } } }),
            JSON.stringify({ type: "assistant", timestamp: iso(T0 + 10), message: { id: "s", usage: { output_tokens: -5, input_tokens: "12" } } }),
            row({ id: "ok", output: 3 })
        ])
        expect(s.summary.usage).toMatchObject({ input: 0, output: 3, cacheRead: 0, cacheCreate: 0 })
    })

    it("leaves `usage` absent when nothing carried usage, so the card shows nothing", () => {
        const s = feed([JSON.stringify({ type: "user", timestamp: iso(T0 + 1), message: { content: "hi" } })])
        expect(s.summary.usage).toBeUndefined()
    })

    it("ignores rows before dispatch (a resume copies old history with old stamps)", () => {
        const s = feed([row({ id: "old", at: T0 - 1, output: 500 }), row({ id: "new", at: T0 + 1, output: 7 })])
        expect(s.summary.usage!.output).toBe(7)
    })

    it("gives the same total fed in arbitrary chunks as fed whole (incremental reading)", () => {
        const text =
            [
                row({ id: "m1", input: 3, output: 10, cr: 400 }),
                row({ id: "m1", input: 3, output: 25, cr: 400 }),
                row({ id: "m2", model: "claude-sonnet-4-6", input: 8, output: 60, cc: 900 })
            ].join("\n") + "\n"
        const whole = feedActivity(emptyActivity(), text, T0)
        for (const step of [1, 7, 64, 333]) {
            let s = emptyActivity()
            for (let i = 0; i < text.length; i += step) s = feedActivity(s, text.slice(i, i + step), T0)
            expect(s.summary.usage).toEqual(whole.summary.usage)
        }
    })

    it("does not mutate the state it was given, nor a summary already pushed", () => {
        const a = feed([row({ id: "m1", output: 10 })])
        const pushed = a.summary.usage
        const b = feedActivity(a, row({ id: "m2", output: 5 }) + "\n", T0)
        expect(a.summary.usage).toBe(pushed)
        expect(pushed!.output).toBe(10)
        expect(a.seen.size).toBe(1)
        expect(b.summary.usage!.output).toBe(15)
    })

    it("bounds the fold memory however long the session runs", () => {
        const lines: string[] = []
        for (let i = 0; i < SEEN_MAX + 50; i++) lines.push(row({ id: `m${i}`, output: 1 }))
        const s = feed(lines)
        expect(s.seen.size).toBe(SEEN_MAX)
        expect(s.summary.usage!.output).toBe(SEEN_MAX + 50)
    })

    it("never takes tokens back when a later row of a message reports less", () => {
        const u = emptyUsage()
        const seen = new Map<string, CountedMessage>()
        const r = (out: number): Record<string, unknown> => JSON.parse(row({ id: "m", output: out }))
        foldUsageRow(u, seen, r(50))
        foldUsageRow(u, seen, r(20))
        expect(u.output).toBe(50)
    })
})

describe("persisted summaries with usage", () => {
    const base = emptyActivity().summary
    it("accepts a well-formed usage and a summary without one", () => {
        expect(isActivitySummary(base)).toBe(true)
        expect(isActivitySummary({ ...base, usage: { input: 1, output: 2, cacheRead: 3, cacheCreate: 4, cost: 0.01 } })).toBe(true)
    })
    it("rejects a malformed usage", () => {
        for (const usage of [
            null,
            [],
            { input: -1, output: 0, cacheRead: 0, cacheCreate: 0, cost: 0 },
            { input: 1.5, output: 0, cacheRead: 0, cacheCreate: 0, cost: 0 },
            { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, cost: Infinity },
            { input: 0, output: 0, cacheRead: 0, cost: 0 }
        ]) {
            expect(isCardUsage(usage)).toBe(false)
            expect(isActivitySummary({ ...base, usage })).toBe(false)
        }
    })
})

describe("pricing math", () => {
    it("prices Opus 5.5 at its own rate, not Opus 5's", () => {
        expect(priceFor("claude-opus-5-5")).toMatchObject({ input: 4, output: 20, cacheRead: 0.2 })
        expect(priceFor("claude-opus-5").output).toBe(25)
        expect(priceFor("claude-opus-5-20260101").output).toBe(25)
        expect(priceFor("claude-sonnet-5-5").cacheRead).toBeCloseTo(0.1, 10)
        expect(priceFor("claude-fable-5-2").output).toBe(40)
        expect(priceFor("claude-fable-5-1").output).toBe(50)
        expect(priceFor("claude-haiku-5-5").output).toBe(0.5)
        expect(priceFor("claude-opus-4-5-20251101").output).toBe(25)
        expect(priceFor("claude-sonnet-4-20250514").output).toBe(15)
    })
    it("adds the four classes at their per-Mtok rates", () => {
        const c = costOf({ model: "claude-sonnet-4-6", input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheCreate: 1_000_000 })
        expect(c).toBeCloseTo(3 + 15 + 0.3 + 3.75, 10)
    })
})

describe("totals and formatting", () => {
    it("sums only cards that have usage, and is null when none do", () => {
        expect(sumUsage([undefined, undefined])).toBeNull()
        const one = { input: 1, output: 2, cacheRead: 3, cacheCreate: 4, cost: 0.5 }
        expect(sumUsage([one, undefined, one])).toEqual({
            usage: { input: 2, output: 4, cacheRead: 6, cacheCreate: 8, cost: 1 },
            cards: 2
        })
    })
    it("formats a token magnitude compactly", () => {
        expect(formatTokens(950)).toBe("950")
        expect(formatTokens(1234)).toBe("1.2k")
        expect(formatTokens(56_789)).toBe("57k")
        expect(formatTokens(999_950)).toBe("1.0M")
        expect(formatTokens(4_120_000)).toBe("4.1M")
        expect(formatTokens(48_000_000)).toBe("48M")
    })
})
