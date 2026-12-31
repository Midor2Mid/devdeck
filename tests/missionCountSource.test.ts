import { describe, it, expect } from "vitest"
import { countSource } from "../src/renderer/src/missionCountSource"

describe("countSource", () => {
    it("counts the change list only for a repo git could read", () => {
        expect(countSource({ isRepo: true })).toBe("list")
    })

    it("asks git:status when nothing is known yet", () => {
        expect(countSource(undefined)).toBe("status")
    })

    it("asks git:status for a plain folder, so its 0 stays an answer and not a failure", () => {
        expect(countSource({ isRepo: false })).toBe("status")
    })

    it("asks git:status for an unborn repo, a gone folder and a missing git", () => {
        // unborn and gone are both isRepo:false; gitMissing is its own flag.
        expect(countSource({ isRepo: false })).toBe("status")
        expect(countSource({ isRepo: false, gitMissing: true })).toBe("status")
        expect(countSource({ isRepo: true, gitMissing: true })).toBe("status")
    })
})
