import { describe, it, expect } from "vitest"
import { bucketCost, fmtDuration } from "../src/renderer/src/usageCostView"
import { summarize, type UsageRec } from "../src/main/usage"

const rec = (model: string, output: number): UsageRec => ({
    model,
    input: 0,
    output,
    cacheRead: 0,
    cacheCreate: 0,
    cacheCreate1h: 0,
    ts: "2026-12-16T10:00:00.000Z"
})

describe("Usage panel bucket cost", () => {
    const sum = summarize(
        [
            { rec: rec("claude-3-opus-20240229", 1000), project: "old" },
            { rec: rec("claude-opus-5-5", 1_000_000), project: "new" },
            { rec: rec("claude-3-opus-20240229", 500), project: "new" }
        ],
        7
    )
    const by = (label: string) => sum.byModel.find((b) => b.label === label)!
    const proj = (label: string) => sum.byProject.find((b) => b.label === label)!

    it("keeps unpriced tokens apart from the estimate", () => {
        expect(by("claude-3-opus-20240229")).toMatchObject({ tokens: 1500, unpriced: 1500, cost: 0 })
        expect(sum.total).toMatchObject({ tokens: 1_001_500, unpriced: 1500 })
        expect(sum.total.cost).toBeCloseTo(20, 6)
    })
    it("shows no dollar figure for a bucket made only of unpriced tokens, never $0.00", () => {
        const c = bucketCost(by("claude-3-opus-20240229"))
        expect(c.text).toBeNull()
        expect(c.tip).toContain("no price")
        expect(bucketCost(proj("old")).text).toBeNull()
    })
    it("marks a mixed bucket's figure as excluding the unpriced tokens", () => {
        const c = bucketCost(proj("new"))
        expect(c.text).toBe("$20.00+")
        expect(c.tip).toContain("Leaves out 500 tokens")
    })
    it("leaves a fully priced bucket as it was", () => {
        expect(bucketCost(by("claude-opus-5-5"))).toEqual({ text: "$20.00" })
        // A bucket from before the field existed reads as fully priced.
        expect(bucketCost({ label: "x", input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0 }).text).toBe("$0.00")
    })
})

describe("fmtDuration", () => {
    it("says 0m when nothing was measured, <1m only for a real short span", () => {
        expect(fmtDuration(0)).toBe("0m")
        expect(fmtDuration(NaN)).toBe("0m")
        expect(fmtDuration(30_000)).toBe("<1m")
        expect(fmtDuration(5 * 60_000)).toBe("5m")
        expect(fmtDuration(125 * 60_000)).toBe("2h 5m")
        expect(fmtDuration(120 * 60_000)).toBe("2h")
    })
})
