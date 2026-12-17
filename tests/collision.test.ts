import { describe, it, expect } from "vitest"
import {
    collisionParts,
    collisionText,
    collisionTip,
    findCollisions,
    shortTitle,
    type CardFiles
} from "../src/renderer/src/collision"

const card = (id: string, cwd: string, files: string[] | null, title = id.toUpperCase()): CardFiles => ({ id, title, cwd, files })

describe("findCollisions", () => {
    it("names the shared file on both cards when separate folders changed it", () => {
        const r = findCollisions([card("a", "D:/r.wt/a", ["src/x.ts", "a.ts"]), card("b", "D:/r.wt/b", ["src/x.ts", "b.ts"])])
        expect(r.a).toEqual([{ otherId: "b", otherTitle: "B", files: ["src/x.ts"] }])
        expect(r.b?.[0].files).toEqual(["src/x.ts"])
    })
    it("no shared file, no line", () => {
        expect(findCollisions([card("a", "D:/a", ["a.ts"]), card("b", "D:/b", ["b.ts"])])).toEqual({})
    })
    it("a card that has changed nothing gets no standing prediction", () => {
        expect(findCollisions([card("new", "D:/r.wt/new", []), card("b", "D:/r.wt/b", ["src/x.ts"])])).toEqual({})
    })
    it("unknown files warn nobody", () => {
        expect(findCollisions([card("a", "D:/a", null), card("b", "D:/b", ["x.ts"])])).toEqual({})
    })
    it("two cards in one folder get no card line - Mission's ownership warning covers that", () => {
        expect(findCollisions([card("a", "D:\\repo", ["x.ts"]), card("b", "D:/repo/", ["x.ts"])])).toEqual({})
    })
})

describe("collision words", () => {
    it("claims a change in a folder, not who is editing", () => {
        const hits = findCollisions([card("a", "D:/a", ["src/x.ts"]), card("b", "D:/b", ["src/x.ts"], "Fix login")]).a!
        expect(collisionText(hits)).toBe("src/x.ts also changed in Card “Fix login”'s folder")
        expect(collisionText(hits)).not.toMatch(/editing/)
    })
    it("puts the file first, for mono and so the ellipsis cuts the title instead", () => {
        const p = collisionParts([
            { otherId: "b", otherTitle: "B", files: ["x", "y", "z"] },
            { otherId: "c", otherTitle: "C", files: ["x"] }
        ])
        expect(p).toEqual({ file: "x", more: " +3", rest: " also changed in Card “B”'s folder" })
    })
    it("every tooltip line ends with a full stop, because newlines collapse", () => {
        const tip = collisionTip([
            { otherId: "b", otherTitle: "B", files: ["x"] },
            { otherId: "c", otherTitle: "C", files: ["y"] }
        ])
        for (const line of tip.split("\n")) expect(line.trim()).toMatch(/\.$/)
        expect(tip).toMatch(/Nothing is blocked\.$/)
    })
    it("a clipped list is flagged as possibly incomplete in the tip", () => {
        const hits = findCollisions([
            { id: "a", title: "A", cwd: "D:/a", files: ["x"], clipped: true },
            { id: "b", title: "B", cwd: "D:/b", files: ["x"] }
        ]).b!
        expect(hits[0].incomplete).toBe(true)
        expect(collisionTip(hits)).toMatch(/may be incomplete\./)
        expect(collisionTip(findCollisions([card("a", "D:/a", ["x"]), card("b", "D:/b", ["x"])]).a!)).not.toMatch(/incomplete/)
    })
    it("clips long titles", () => {
        expect(shortTitle("a".repeat(60)).length).toBe(40)
        expect(collisionParts([{ otherId: "b", otherTitle: "a".repeat(60), files: ["x"] }]).rest.length).toBeLessThan(60)
    })
})
