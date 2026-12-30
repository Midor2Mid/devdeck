import { describe, it, expect, vi } from "vitest"
import { handOffFocus, takeFocusReturn } from "../src/renderer/src/focusReturn"

describe("focusReturn (ux 2027-01-05 #1)", () => {
    it("a window opened by a palette command returns to the palette's opener", () => {
        const opener = { isConnected: true }
        const body = { isConnected: true }
        handOffFocus(opener)
        expect(takeFocusReturn(body)).toBe(opener)
        // Taken once: the next window falls back to what is focused.
        expect(takeFocusReturn(body)).toBe(body)
    })

    it("a hand-off nobody takes in this task expires", () => {
        vi.useFakeTimers()
        try {
            const opener = { isConnected: true }
            handOffFocus(opener)
            vi.runAllTimers()
            expect(takeFocusReturn(null)).toBeNull()
        } finally {
            vi.useRealTimers()
        }
    })

    it("a disconnected opener is no target", () => {
        handOffFocus({ isConnected: false })
        const fallback = { isConnected: true }
        expect(takeFocusReturn(fallback)).toBe(fallback)
    })
})
