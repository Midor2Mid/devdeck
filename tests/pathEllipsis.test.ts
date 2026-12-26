import { describe, it, expect } from "vitest"
import { splitPathTail } from "../src/renderer/src/pathEllipsis"

describe("splitPathTail", () => {
    it("keeps the parent folder and the leaf as the tail", () => {
        expect(splitPathTail("C:/Users/Admin/AppData/Local/Temp/proj/alpha-web")).toEqual({
            head: "C:/Users/Admin/AppData/Local/Temp/",
            tail: "proj/alpha-web"
        })
    })

    it("tells siblings apart by their tails", () => {
        const a = splitPathTail("C:/Temp/claude/s/5037/proj/alpha-web").tail
        const b = splitPathTail("C:/Temp/claude/s/5037/proj/beta-api").tail
        expect(a).not.toBe(b)
    })

    it("keeps backslashes as typed", () => {
        expect(splitPathTail("D:\\work\\clients\\acme\\api")).toEqual({
            head: "D:\\work\\clients\\",
            tail: "acme\\api"
        })
    })

    it("treats a trailing separator as absent", () => {
        expect(splitPathTail("C:/x/y/proj/")).toEqual(splitPathTail("C:/x/y/proj"))
    })

    it("is all tail when the path is no longer than the tail", () => {
        expect(splitPathTail("C:/proj")).toEqual({ head: "", tail: "C:/proj" })
        expect(splitPathTail("/home")).toEqual({ head: "", tail: "/home" })
        expect(splitPathTail("proj")).toEqual({ head: "", tail: "proj" })
    })

    it("honours a different tail length", () => {
        expect(splitPathTail("C:/a/b/c", 1)).toEqual({ head: "C:/a/b/", tail: "c" })
    })

    it("joins back into the original path", () => {
        const p = "\\\\server\\share\\team\\repo"
        const { head, tail } = splitPathTail(p)
        expect(head + tail).toBe(p)
    })
})
