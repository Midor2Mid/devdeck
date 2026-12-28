import { describe, it, expect } from "vitest"
import { gridColumns, lastCardSpan } from "../src/renderer/src/gridLayout"

describe("terminal grid geometry", () => {
    it("counts the columns auto-fit lays out", () => {
        expect(gridColumns(1200)).toBe(3) // 1180 inner: 3 x 380 + 2 x 10 = 1160
        expect(gridColumns(1150)).toBe(2)
        expect(gridColumns(300)).toBe(1)
    })
    it("spans the last card over the hole in the last row", () => {
        expect(lastCardSpan(7, 3)).toBe(3)
        expect(lastCardSpan(8, 3)).toBe(2)
        expect(lastCardSpan(9, 3)).toBe(1)
        expect(lastCardSpan(5, 2)).toBe(2)
    })
    it("leaves a single row and a single column alone", () => {
        expect(lastCardSpan(2, 3)).toBe(1)
        expect(lastCardSpan(5, 1)).toBe(1)
    })
})
