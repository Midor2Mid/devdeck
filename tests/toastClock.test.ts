import { describe, expect, it } from "vitest"
import { nextToastHold, toastHeld, toastRemaining } from "../src/renderer/src/toast"

describe("toastRemaining", () => {
    it("counts down what was left by the time it ran", () => {
        expect(toastRemaining(8000, 3000)).toBe(5000)
    })
    it("never leaves less than 1.5 s once released, so it cannot vanish under the eye", () => {
        expect(toastRemaining(8000, 7900)).toBe(1500)
        expect(toastRemaining(2000, 9000)).toBe(1500)
    })
})

describe("nextToastHold", () => {
    const none = { hovered: false, focused: false }
    it("holds while either the pointer or focus is on the toast", () => {
        const focused = nextToastHold(none, "focus")
        const both = nextToastHold(focused, "enter")
        expect(toastHeld(both)).toBe(true)
        // Pointer leaves, Undo still has focus: still held.
        expect(toastHeld(nextToastHold(both, "leave"))).toBe(true)
        // Focus leaves, pointer still over it: still held.
        expect(toastHeld(nextToastHold(both, "blur"))).toBe(true)
        expect(toastHeld(nextToastHold(nextToastHold(both, "leave"), "blur"))).toBe(false)
    })
    it("returns the same object when nothing changed, so no re-render", () => {
        const h = { hovered: true, focused: false }
        expect(nextToastHold(h, "enter")).toBe(h)
        expect(nextToastHold(none, "blur")).toBe(none)
    })
})
