import { describe, it, expect } from "vitest"
import {
    monacoMotion,
    reducedMotionSource,
    terminalCursorBlink,
    type MatchMedia
} from "../src/renderer/src/reducedMotion"

/** A media query list whose answer the test flips, like an emulation would. */
function fakeMatchMedia(initial: boolean): { mm: MatchMedia; set: (v: boolean) => void; queries: string[]; listeners: Set<() => void> } {
    const listeners = new Set<() => void>()
    const queries: string[] = []
    const list = {
        matches: initial,
        addEventListener: (_: "change", fn: () => void) => void listeners.add(fn),
        removeEventListener: (_: "change", fn: () => void) => void listeners.delete(fn)
    }
    return {
        mm: (q) => {
            queries.push(q)
            return list
        },
        set: (v) => {
            list.matches = v
            for (const fn of listeners) fn()
        },
        queries,
        listeners
    }
}

describe("reducedMotionSource", () => {
    it("reads prefers-reduced-motion and follows a change live", () => {
        const f = fakeMatchMedia(false)
        const src = reducedMotionSource(f.mm)
        expect(f.queries).toEqual(["(prefers-reduced-motion: reduce)"])
        expect(src.read()).toBe(false)
        let calls = 0
        const off = src.subscribe(() => calls++)
        f.set(true)
        expect(calls).toBe(1)
        expect(src.read()).toBe(true)
        off()
        expect(f.listeners.size).toBe(0)
    })

    it("is not reduced when there is no matchMedia to ask", () => {
        const src = reducedMotionSource(undefined)
        expect(src.read()).toBe(false)
        expect(() => src.subscribe(() => {})()).not.toThrow()
    })
})

describe("terminalCursorBlink", () => {
    it("blinks only for a live pane with motion allowed", () => {
        expect(terminalCursorBlink(false, false)).toBe(true)
        expect(terminalCursorBlink(false, true)).toBe(false)
        expect(terminalCursorBlink(true, false)).toBe(false)
        expect(terminalCursorBlink(true, true)).toBe(false)
    })
})

describe("monacoMotion", () => {
    it("turns off the caret blink and smooth scrolling together", () => {
        expect(monacoMotion(true)).toEqual({ cursorBlinking: "solid", smoothScrolling: false })
        expect(monacoMotion(false)).toEqual({ cursorBlinking: "blink", smoothScrolling: true })
    })
})
