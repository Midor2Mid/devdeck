import { describe, it, expect } from "vitest"
import { WaitingNotices, waitingText } from "../src/renderer/src/waitingNotice"

describe("WaitingNotices", () => {
    it("notifies a finished agent only while the window is not focused", () => {
        const n = new WaitingNotices()
        expect(n.shouldNotify("t1", true, true)).toBe(false)
        expect(n.shouldNotify("t1", true, false)).toBe(true)
    })

    it("notifies once per session per absence", () => {
        const n = new WaitingNotices()
        expect(n.shouldNotify("t1", true, false)).toBe(true)
        expect(n.shouldNotify("t1", true, false)).toBe(false)
        expect(n.shouldNotify("t2", true, false)).toBe(true)
        n.reset()
        expect(n.shouldNotify("t1", true, false)).toBe(true)
    })

    it("respects the toggle", () => {
        expect(new WaitingNotices().shouldNotify("t1", false, false)).toBe(false)
    })

    it("says which agent is waiting", () => {
        expect(waitingText("claude · app")).toBe("claude · app finished and is waiting for you")
    })
})
