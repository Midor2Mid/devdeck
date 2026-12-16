import { describe, it, expect } from "vitest"
import { judgePick, type PickState } from "../src/renderer/src/browserPickFlow"

const live: PickState = { mine: 3, current: 3, mode: true, navigating: false, editing: false }
const el = { selector: "#a", tag: "a", text: "x", url: "https://x.test/" }

describe("judgePick", () => {
    it("accepts the current pick while mode is on", () => {
        expect(judgePick(live, el)).toEqual({ kind: "accept", picked: el })
    })

    it("drops a stale answer or one that arrives after mode went off", () => {
        expect(judgePick({ ...live, mine: 2 }, el)).toEqual({ kind: "ignore" })
        expect(judgePick({ ...live, mode: false }, el)).toEqual({ kind: "ignore" })
        expect(judgePick({ ...live, mine: 2 }, null)).toEqual({ kind: "ignore" })
    })

    it("validates again: a malformed answer is not a pick", () => {
        expect(judgePick(live, { selector: 1 })).toEqual({ kind: "off" })
        const r = judgePick(live, { ...el, text: "\u001b[Z" + "y".repeat(500) })
        expect(r.kind === "accept" && r.picked.text.length).toBe(120)
    })

    it("no pick: waits out a navigation, otherwise mode goes off", () => {
        expect(judgePick({ ...live, navigating: true }, null)).toEqual({ kind: "wait" })
        expect(judgePick(live, null)).toEqual({ kind: "off" })
    })

    it("never replaces the element of a comment being edited, nor turns mode off under it", () => {
        // I1: a pick that lands while the modal is open would swap the element
        // and clear the typed note.
        expect(judgePick({ ...live, editing: true }, el)).toEqual({ kind: "ignore" })
        expect(judgePick({ ...live, editing: true }, null)).toEqual({ kind: "ignore" })
    })
})
