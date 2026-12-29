import { describe, it, expect } from "vitest"
import { useConfirm, enterAnswer } from "../src/renderer/src/confirm"

describe("useConfirm", () => {
    it("resolves an answered request with the answer", async () => {
        const p = useConfirm.getState().ask({ message: "go?" })
        useConfirm.getState().answer(true)
        await expect(p).resolves.toBe(true)
    })

    it("cancels a displaced request instead of dropping it", async () => {
        // A dropped resolver leaves its awaiter suspended forever; a caller that
        // took a lock before awaiting would then never release it.
        const first = useConfirm.getState().ask({ message: "first" })
        useConfirm.getState().ask({ message: "second" })
        await expect(first).resolves.toBe(false)
    })

    it("still answers the request that displaced it", async () => {
        useConfirm.getState().ask({ message: "first" })
        const second = useConfirm.getState().ask({ message: "second" })
        useConfirm.getState().answer(true)
        await expect(second).resolves.toBe(true)
    })
})

describe("enterAnswer", () => {
    it("confirms an ordinary prompt on Enter", () => {
        expect(enterAnswer({})).toBe(true)
    })

    it("never confirms a destructive prompt on a bare Enter", () => {
        expect(enterAnswer({ danger: true })).toBeNull()
    })
})

describe("choose (three answers)", () => {
    it("resolves confirm, alt and cancel", async () => {
        const a = useConfirm.getState().choose({ message: "?", altLabel: "Discard" })
        useConfirm.getState().answer(true)
        await expect(a).resolves.toBe("confirm")
        const b = useConfirm.getState().choose({ message: "?", altLabel: "Discard" })
        useConfirm.getState().answer("alt")
        await expect(b).resolves.toBe("alt")
        const c = useConfirm.getState().choose({ message: "?", altLabel: "Discard" })
        useConfirm.getState().answer(false)
        await expect(c).resolves.toBe("cancel")
    })
    it("a displaced choice is a cancel, never a discard", async () => {
        const first = useConfirm.getState().choose({ message: "first", altLabel: "Discard" })
        useConfirm.getState().ask({ message: "second" })
        await expect(first).resolves.toBe("cancel")
        useConfirm.getState().answer(false)
    })
    it("ask never shows the third button", () => {
        void useConfirm.getState().ask({ message: "?", altLabel: "Discard" })
        expect(useConfirm.getState().current?.altLabel).toBeUndefined()
        useConfirm.getState().answer(false)
    })
})
