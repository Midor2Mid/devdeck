import { describe, it, expect } from "vitest"
import { isNavigationKey, outsidePress, shouldRestoreFocus } from "../src/renderer/src/dismiss"

describe("outsidePress", () => {
    it("ignores presses inside the popover or on its trigger", () => {
        expect(outsidePress({ inPopover: true, onAnchor: false, onScrim: false })).toBe("ignore")
        expect(outsidePress({ inPopover: false, onAnchor: true, onScrim: false })).toBe("ignore")
    })
    it("closes AND lets an outside press through to what it landed on", () => {
        expect(outsidePress({ inPopover: false, onAnchor: false, onScrim: false })).toBe("close")
    })
    it("swallows a press on a bare scrim so one press closes one layer", () => {
        expect(outsidePress({ inPopover: false, onAnchor: false, onScrim: true })).toBe("close-swallow")
    })
})

describe("shouldRestoreFocus", () => {
    it("restores after Escape or a chosen item, and when focus fell to body", () => {
        expect(shouldRestoreFocus({ activeInPopover: true, activeIsBody: false })).toBe(true)
        expect(shouldRestoreFocus({ activeInPopover: false, activeIsBody: true })).toBe(true)
    })
    it("does not pull focus back from where the user just put it", () => {
        expect(shouldRestoreFocus({ activeInPopover: false, activeIsBody: false })).toBe(false)
    })
})

describe("isNavigationKey", () => {
    it("is Tab and the arrows, not Escape, Enter or a letter", () => {
        for (const k of ["Tab", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "F6"])
            expect(isNavigationKey(k)).toBe(true)
        for (const k of ["Escape", "Enter", " ", "a", "Shift"]) expect(isNavigationKey(k)).toBe(false)
    })
})
