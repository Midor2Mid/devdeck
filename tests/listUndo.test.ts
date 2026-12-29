import { describe, it, expect, beforeEach } from "vitest"
import { reinsertAt, removeAt, removedLabel, removeWithUndo } from "../src/renderer/src/listUndo"
import { useToasts } from "../src/renderer/src/toast"

describe("removeAt / reinsertAt", () => {
    it("takes item i out and hands it back", () => {
        expect(removeAt(["a", "b", "c"], 1)).toEqual({ next: ["a", "c"], removed: "b" })
    })
    it("restores at the same index", () => {
        expect(reinsertAt(["a", "c"], "b", 1)).toEqual(["a", "b", "c"])
    })
    it("clamps an index the list has since outgrown", () => {
        expect(reinsertAt(["a"], "z", 5)).toEqual(["a", "z"])
        expect(reinsertAt([], "z", 2)).toEqual(["z"])
    })
})

describe("removeWithUndo", () => {
    let list: string[]
    const update = (fn: (l: string[]) => string[]): void => {
        list = fn(list)
    }
    beforeEach(() => {
        list = ["one", "two", "three"]
        useToasts.setState({ toasts: [] })
    })

    it("removes at once and offers Undo naming what went", () => {
        removeWithUndo(list, update, 1, removedLabel("pipeline", "two"))
        expect(list).toEqual(["one", "three"])
        const t = useToasts.getState().toasts[0]
        expect(t.text).toBe('Removed pipeline "two"')
        expect(t.actionLabel).toBe("Undo")
    })

    it("Undo restores into the list as it is now, keeping later edits", () => {
        removeWithUndo(list, update, 1, "x")
        list = [...list, "four"]
        useToasts.getState().toasts[0].onAction!()
        expect(list).toEqual(["one", "two", "three", "four"])
    })

    it("a second Undo does not duplicate the row", () => {
        removeWithUndo(list, update, 0, "x")
        const undo = useToasts.getState().toasts[0].onAction!
        undo()
        undo()
        expect(list).toEqual(["one", "two", "three"])
    })

    it("an index past the end removes nothing and shows no toast", () => {
        removeWithUndo(list, update, 9, "x")
        expect(list).toEqual(["one", "two", "three"])
        expect(useToasts.getState().toasts).toHaveLength(0)
    })
})

describe("removedLabel", () => {
    it("quotes a name, falls back to the kind, and shortens long names", () => {
        expect(removedLabel("snippet", "fix")).toBe('snippet "fix"')
        expect(removedLabel("snippet", "  ")).toBe("snippet")
        expect(removedLabel("step", "x".repeat(50))).toBe(`step "${"x".repeat(40)}…"`)
    })
})
