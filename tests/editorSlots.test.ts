import { describe, it, expect } from "vitest"
import { slotOf, updateSlot, type EditorSlots } from "../src/renderer/src/editorSlots"

describe("editor slots per project", () => {
    it("starts every project with nothing open", () => {
        expect(slotOf({}, "a")).toEqual({ files: [], activePath: null })
    })

    it("keeps one project's open files out of another's", () => {
        let slots: EditorSlots<string> = {}
        slots = updateSlot(slots, "a", (s) => ({ files: [...s.files, "A/x.ts"], activePath: "A/x.ts" }))
        slots = updateSlot(slots, "b", (s) => ({ ...s, files: [...s.files, "B/y.ts"] }))
        expect(slotOf(slots, "a").files).toEqual(["A/x.ts"])
        expect(slotOf(slots, "b")).toEqual({ files: ["B/y.ts"], activePath: null })
    })
})
