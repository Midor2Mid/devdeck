import { describe, it, expect } from "vitest"
import { collisionText, collisionTip, findCollisions, shortTitle, type CardFiles } from "../src/renderer/src/collision"

const card = (id: string, cwd: string, files: string[] | null, title = id.toUpperCase()): CardFiles => ({ id, title, cwd, files })

describe("findCollisions", () => {
    it("warns both cards when separate worktrees touch the same file", () => {
        const r = findCollisions([card("a", "D:/r.wt/a", ["src/x.ts", "a.ts"]), card("b", "D:/r.wt/b", ["src/x.ts", "b.ts"])])
        expect(r.a).toEqual([{ otherId: "b", otherTitle: "B", files: ["src/x.ts"], sameFolder: false }])
        expect(r.b?.[0].files).toEqual(["src/x.ts"])
    })
    it("no overlap, no warning", () => {
        expect(findCollisions([card("a", "D:/a", ["a.ts"]), card("b", "D:/b", ["b.ts"])])).toEqual({})
    })
    it("a fresh card is warned about everything a running card is editing; the running card is not warned", () => {
        const r = findCollisions([card("new", "D:/r.wt/new", []), card("b", "D:/r.wt/b", ["src/x.ts"])])
        expect(r.new?.[0].files).toEqual(["src/x.ts"])
        expect(r.b).toBeUndefined()
    })
    it("unknown files warn nobody - unknown is not fresh", () => {
        const r = findCollisions([card("a", "D:/a", null), card("b", "D:/b", ["x.ts"])])
        expect(r).toEqual({})
    })
    it("two cards in one folder share its changes and say so", () => {
        const r = findCollisions([card("a", "D:\\repo", ["x.ts"]), card("b", "D:/repo/", ["x.ts"])])
        expect(r.a?.[0].sameFolder).toBe(true)
        expect(r.b?.[0].sameFolder).toBe(true)
    })
})

describe("collision words", () => {
    it("names the other card and the file", () => {
        const hits = findCollisions([card("a", "D:/a", ["src/x.ts"]), card("b", "D:/b", ["src/x.ts"], "Fix login")]).a!
        expect(collisionText(hits)).toBe("Card “Fix login” is editing src/x.ts")
    })
    it("counts extra files and cards", () => {
        const text = collisionText([
            { otherId: "b", otherTitle: "B", files: ["x", "y", "z"], sameFolder: false },
            { otherId: "c", otherTitle: "C", files: ["x"], sameFolder: false }
        ])
        expect(text).toBe("Card “B” is editing x and 2 more files; 1 more card overlaps")
    })
    it("says same folder instead of claiming authorship", () => {
        expect(collisionText([{ otherId: "b", otherTitle: "B", files: ["x"], sameFolder: true }])).toMatch(/same folder - x changed there/)
    })
    it("clips long titles and says nothing is blocked", () => {
        expect(shortTitle("a".repeat(60)).length).toBe(40)
        expect(collisionTip([{ otherId: "b", otherTitle: "B", files: ["x"], sameFolder: false }])).toMatch(/Nothing is blocked/)
    })
})
