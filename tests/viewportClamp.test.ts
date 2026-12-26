import { describe, it, expect } from "vitest"
import { horizontalShift } from "../src/renderer/src/viewportClamp"

describe("horizontalShift", () => {
    it("leaves a popover that fits where it is", () => {
        expect(horizontalShift(100, 320, 1384)).toBe(0)
    })

    it("slides the Scripts popover back inside at 1384px (it ran to 1506)", () => {
        const dx = horizontalShift(1286, 1506, 1384)
        expect(1506 + dx).toBe(1384 - 8)
        expect(dx).toBe(-130)
    })

    it("pushes a popover that starts off the left edge back in", () => {
        expect(horizontalShift(-40, 180, 1384)).toBe(48)
    })

    it("pins a popover wider than the window to the left edge", () => {
        // Its start is what stays readable.
        expect(horizontalShift(300, 1500, 1000) + 300).toBe(8)
    })

    it("honours a custom edge", () => {
        expect(horizontalShift(900, 1010, 1000, 0)).toBe(-10)
    })
})
