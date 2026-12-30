import { describe, it, expect } from "vitest"
import { arrowAlong, arrowOf, moveSash, sashForArrow, sashPercent, SASH_STEP, PANE_MIN } from "../src/renderer/src/splitKeys"

describe("sashForArrow (the pane chord, ux 2027-01-05 #5)", () => {
    it("moves the divider in the arrow's direction", () => {
        // Left pane of two: Right moves its far divider right (it grows),
        // Left moves the same divider left (it shrinks).
        expect(sashForArrow("row", 0, 2, "right")).toEqual({ sash: 0, sign: 1 })
        expect(sashForArrow("row", 0, 2, "left")).toEqual({ sash: 0, sign: -1 })
        // Right pane of two: the only divider is its near edge.
        expect(sashForArrow("row", 1, 2, "right")).toEqual({ sash: 0, sign: 1 })
        expect(sashForArrow("row", 1, 2, "left")).toEqual({ sash: 0, sign: -1 })
    })

    it("a middle pane uses its far edge forward and its near edge back", () => {
        expect(sashForArrow("row", 1, 3, "right")).toEqual({ sash: 1, sign: 1 })
        expect(sashForArrow("row", 1, 3, "left")).toEqual({ sash: 0, sign: -1 })
        expect(sashForArrow("col", 2, 3, "down")).toEqual({ sash: 1, sign: 1 })
        expect(sashForArrow("col", 0, 3, "up")).toEqual({ sash: 0, sign: -1 })
    })

    it("is null across the split, so the caller tries the split around it", () => {
        expect(sashForArrow("row", 0, 2, "up")).toBeNull()
        expect(sashForArrow("col", 0, 2, "right")).toBeNull()
        expect(sashForArrow("row", 0, 1, "right")).toBeNull()
    })
})

describe("moveSash", () => {
    it("moves only the two panes beside the divider", () => {
        expect(moveSash([300, 300, 300], 1, 50)).toEqual([300, 350, 250])
        expect(moveSash([300, 300], 0, -40)).toEqual([260, 340])
    })

    it("clamps at the pane minimum rather than refusing", () => {
        expect(moveSash([300, 200], 0, 500)).toEqual([380, PANE_MIN])
        expect(moveSash([300, 200], 0, -500)).toEqual([PANE_MIN, 380])
    })

    it("never grows a move against a pane already under the floor", () => {
        expect(moveSash([100, 500], 0, -20)).toEqual([100, 500])
        expect(moveSash([100, 500], 0, 20)).toEqual([120, 480])
    })

    it("ignores a divider that does not exist", () => {
        expect(moveSash([300, 300], 1, 50)).toEqual([300, 300])
        expect(moveSash([300, 300], -1, 50)).toEqual([300, 300])
    })

    it("one step is 5% of the split", () => {
        expect(SASH_STEP).toBe(0.05)
    })
})

describe("sashPercent (aria-valuenow)", () => {
    it("is where the divider sits along the split", () => {
        expect(sashPercent([300, 300], 0)).toBe(50)
        expect(sashPercent([200, 300, 500], 1)).toBe(50)
        expect(sashPercent([100, 300], 0)).toBe(25)
        expect(sashPercent([0, 0], 0)).toBe(50)
    })
})

describe("arrowAlong / arrowOf", () => {
    it("matches a split's axis", () => {
        expect(arrowAlong("row", "left")).toBe(true)
        expect(arrowAlong("row", "up")).toBe(false)
        expect(arrowAlong("col", "down")).toBe(true)
        expect(arrowOf("ArrowUp")).toBe("up")
        expect(arrowOf("Enter")).toBeNull()
    })
})
