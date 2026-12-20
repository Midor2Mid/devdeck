import { describe, it, expect, beforeEach } from "vitest"
import { shouldLaunch, resetLaunchGuard, launchFromChord, DOUBLE_CLICK_MS } from "../src/renderer/src/launchGuard"

/**
 * A launch card is a single-click control and Windows delivers a double-click
 * to one as two clicks, so a stray double-click started two sessions. For an
 * agent that is two paid CLI processes.
 */
describe("shouldLaunch", () => {
    beforeEach(() => {
        resetLaunchGuard()
    })

    it("allows the first launch", () => {
        expect(shouldLaunch("claude", 1000)).toBe(true)
    })

    it("swallows the same id inside the double-click window", () => {
        expect(shouldLaunch("claude", 1000)).toBe(true)
        expect(shouldLaunch("claude", 1000)).toBe(false)
        expect(shouldLaunch("claude", 1000 + DOUBLE_CLICK_MS - 1)).toBe(false)
    })

    it("allows the same id once the window has passed", () => {
        // A deliberate second session must still be possible - this is a
        // double-click guard, not a rate limit.
        expect(shouldLaunch("claude", 1000)).toBe(true)
        expect(shouldLaunch("claude", 1000 + DOUBLE_CLICK_MS)).toBe(true)
    })

    it("never blocks a different id", () => {
        // Clicking Claude then Codex in quick succession is two intents.
        expect(shouldLaunch("claude", 1000)).toBe(true)
        expect(shouldLaunch("codex", 1000)).toBe(true)
        expect(shouldLaunch("shell", 1000)).toBe(true)
    })

    it("is shared across click sites, because one gesture can hit two of them", () => {
        // The launcher card and the tab bar's `+ <agent>` are different
        // components offering the same act.
        expect(shouldLaunch("claude", 5000)).toBe(true)
        expect(shouldLaunch("claude", 5100)).toBe(false)
    })

    it("does not block a re-launch after an unrelated one intervenes", () => {
        expect(shouldLaunch("claude", 1000)).toBe(true)
        expect(shouldLaunch("codex", 1100)).toBe(true)
        // `last` now holds codex, so claude is allowed again even inside 500ms.
        // That is correct: two different controls were pressed, not one twice.
        expect(shouldLaunch("claude", 1200)).toBe(true)
    })
})

describe("launchFromChord (Ctrl+Shift+Enter)", () => {
    beforeEach(() => {
        resetLaunchGuard()
    })

    it("launches a fresh press", () => {
        const launched: string[] = []
        expect(launchFromChord("claude", false, (id) => launched.push(id), 1000)).toBe(true)
        expect(launched).toEqual(["claude"])
    })

    it("swallows a double press inside the window, like the button", () => {
        const launched: string[] = []
        launchFromChord("claude", false, (id) => launched.push(id), 1000)
        expect(launchFromChord("claude", false, (id) => launched.push(id), 1200)).toBe(false)
        expect(launched).toHaveLength(1)
    })

    it("never launches on auto-repeat, however long the key is held", () => {
        // shouldLaunch alone would let one through every DOUBLE_CLICK_MS.
        const launched: string[] = []
        launchFromChord("claude", false, (id) => launched.push(id), 1000)
        for (let t = 1030; t < 1000 + DOUBLE_CLICK_MS * 4; t += 30) {
            launchFromChord("claude", true, (id) => launched.push(id), t)
        }
        expect(launched).toHaveLength(1)
    })

    it("shares the guard with the button: a click then the chord is one launch", () => {
        const launched: string[] = []
        expect(shouldLaunch("claude", 1000)).toBe(true)
        expect(launchFromChord("claude", false, (id) => launched.push(id), 1100)).toBe(false)
        expect(launched).toEqual([])
    })

    it("does nothing when no agent is configured", () => {
        const launched: string[] = []
        expect(launchFromChord(undefined, false, (id) => launched.push(id), 1000)).toBe(false)
        expect(launched).toEqual([])
    })
})
