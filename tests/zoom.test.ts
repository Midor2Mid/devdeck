import { describe, expect, it } from "vitest"
import { clampZoom, isZoomStep, nextZoom } from "../src/main/zoom"

describe("nextZoom", () => {
    it("steps up and down through the fixed steps", () => {
        expect(nextZoom(1, 1)).toBe(1.1)
        expect(nextZoom(1.1, 1)).toBe(1.25)
        expect(nextZoom(1.25, -1)).toBe(1.1)
        expect(nextZoom(1, -1)).toBe(0.9)
    })
    it("stops at both ends instead of leaving the clamp", () => {
        expect(nextZoom(1.5, 1)).toBe(1.5)
        expect(nextZoom(0.8, -1)).toBe(0.8)
    })
    it("snaps an off-step factor to the next step in the asked direction", () => {
        expect(nextZoom(1.17, 1)).toBe(1.25)
        expect(nextZoom(1.17, -1)).toBe(1.1)
    })
    it("resets to 100%", () => {
        expect(nextZoom(1.5, 0)).toBe(1)
    })
})

describe("clampZoom", () => {
    it("keeps a usable stored factor and clamps an extreme one", () => {
        expect(clampZoom(1.25)).toBe(1.25)
        expect(clampZoom(3)).toBe(1.5)
        expect(clampZoom(0.2)).toBe(0.8)
    })
    it("treats a missing or broken value as 100%", () => {
        expect(clampZoom(undefined)).toBe(1)
        expect(clampZoom("1.5")).toBe(1)
        expect(clampZoom(NaN)).toBe(1)
    })
})

describe("isZoomStep", () => {
    it("accepts only -1, 0 and 1", () => {
        expect([-1, 0, 1].every(isZoomStep)).toBe(true)
        expect([2, "1", null, 0.5].some(isZoomStep)).toBe(false)
    })
})
