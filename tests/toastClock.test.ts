import { describe, expect, it } from "vitest"
import { toastRemaining } from "../src/renderer/src/toast"

describe("toastRemaining", () => {
    it("counts down what was left by the time it ran", () => {
        expect(toastRemaining(8000, 3000)).toBe(5000)
    })
    it("never leaves less than 1.5 s once released, so it cannot vanish under the eye", () => {
        expect(toastRemaining(8000, 7900)).toBe(1500)
        expect(toastRemaining(2000, 9000)).toBe(1500)
    })
})
