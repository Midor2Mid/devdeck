import { describe, it, expect } from "vitest"
import { placeFloating } from "../src/renderer/src/floating"

const VP = { width: 1384, height: 835 }
const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h })

describe("placeFloating", () => {
    it("centres below the anchor when there is room", () => {
        const p = placeFloating(box(600, 100, 40, 20), { width: 100, height: 30 }, VP)
        expect(p).toEqual({ left: 570, top: 128, side: "bottom" })
    })

    it("clamps a tip at the left edge instead of running off it (topbar Run)", () => {
        // A 220px tip centred on a 24px button at x=10 would start at -88.
        const p = placeFloating(box(10, 8, 24, 24), { width: 220, height: 28 }, VP)
        expect(p.left).toBe(8)
    })

    it("clamps at the right edge (terminal toolbar More)", () => {
        const p = placeFloating(box(1350, 40, 24, 24), { width: 200, height: 28 }, VP)
        expect(p.left + 200).toBe(VP.width - 8)
    })

    it("flips a top tip below when the anchor is at the top edge", () => {
        const p = placeFloating(box(600, 2, 40, 20), { width: 100, height: 30 }, VP, { side: "top" })
        expect(p.side).toBe("bottom")
        expect(p.top).toBe(30)
    })

    it("flips a bottom tip above when the anchor is at the bottom edge (deck)", () => {
        const p = placeFloating(box(600, 810, 40, 20), { width: 100, height: 30 }, VP)
        expect(p.side).toBe("top")
        expect(p.top).toBe(810 - 8 - 30)
    })

    it("flips right to left at the right edge, and clamps vertically", () => {
        const p = placeFloating(box(1360, 825, 20, 10), { width: 120, height: 40 }, VP, { side: "right" })
        expect(p.side).toBe("left")
        expect(p.left).toBe(1360 - 8 - 120)
        expect(p.top + 40).toBe(VP.height - 8)
    })

    it("keeps the preferred side when the opposite side has even less room", () => {
        // Tall box, tiny window: neither side fits; stay put and clamp.
        const p = placeFloating(box(100, 60, 20, 20), { width: 50, height: 200 }, { width: 400, height: 150 }, { side: "bottom" })
        expect(p.side).toBe("bottom")
        expect(p.top).toBe(8)
    })

    it("pins a box wider than the window to the left edge", () => {
        const p = placeFloating(box(100, 100, 20, 20), { width: 600, height: 20 }, { width: 400, height: 400 })
        expect(p.left).toBe(8)
    })

    it("aligns a menu's end with the anchor's end, flipping above when needed", () => {
        const p = placeFloating(box(1200, 800, 30, 20), { width: 200, height: 120 }, VP, { align: "end", gap: 6 })
        expect(p).toEqual({ left: 1030, top: 800 - 6 - 120, side: "top" })
    })
})
