import { describe, it, expect } from "vitest"
import { FIND_LIVE_DEBOUNCE_MS, findStatusText, liveFindQuery, stripWheelDelta } from "../src/renderer/src/termFind"

describe("findStatusText", () => {
    it("says No matches for a search that found nothing", () => {
        expect(findStatusText({ index: -1, count: 0 })).toBe("No matches")
    })
    it("counts without a position when none is selected", () => {
        expect(findStatusText({ index: -1, count: 1 })).toBe("1 match")
        expect(findStatusText({ index: -1, count: 4 })).toBe("4 matches")
    })
    it("is 1-based for the current match", () => {
        expect(findStatusText({ index: 0, count: 2 })).toBe("1 of 2")
    })
})

describe("stripWheelDelta", () => {
    it("turns a vertical wheel sideways", () => {
        expect(stripWheelDelta(0, 100)).toBe(100)
        expect(stripWheelDelta(0, -40)).toBe(-40)
    })
    it("leaves a horizontal (trackpad) scroll to the browser", () => {
        expect(stripWheelDelta(30, 10)).toBe(0)
    })
})

describe("liveFindQuery", () => {
    it("skips only the empty box", () => {
        expect(liveFindQuery("")).toBeNull()
        expect(liveFindQuery(" ")).toBe(" ")
        expect(liveFindQuery("echo")).toBe("echo")
    })
    it("debounces briefly enough to feel live", () => {
        expect(FIND_LIVE_DEBOUNCE_MS).toBeGreaterThan(0)
        expect(FIND_LIVE_DEBOUNCE_MS).toBeLessThanOrEqual(300)
    })
})
