import { describe, it, expect } from "vitest"
import { markParts, searchEmpty, searchFoot } from "../src/renderer/src/searchView"
import type { SearchResult } from "../src/preload/index"

const hit = (projectId: string) => ({ projectId, projectName: projectId, file: "f", absPath: "/f", line: 1, text: "x" })
const result = (over: Partial<SearchResult>): SearchResult => ({ hits: [], skipped: [], capped: [], totalCapped: false, ...over })

describe("searchFoot", () => {
    it("counts matches and projects, and names a project it could not search", () => {
        expect(
            searchFoot(
                result({
                    hits: [hit("a"), hit("a"), hit("b")],
                    skipped: [{ name: "demo", reason: "git timed out" }]
                })
            )
        ).toBe("3 matches in 2 projects · couldn't search demo (git timed out)")
    })
    it("discloses a per-project cut and the total cap", () => {
        expect(searchFoot(result({ hits: [hit("a")], capped: ["api"], totalCapped: true }))).toBe(
            "1 match in 1 project · first 50 shown in api · showing the first 300"
        )
    })
    it("says nothing extra for an empty, complete search", () => {
        expect(searchFoot(result({}))).toBe("")
    })
})

describe("searchEmpty", () => {
    it("is a plain zero only when every project was searched", () => {
        expect(searchEmpty(result({}))).toBe("No matches.")
        expect(searchEmpty(result({ skipped: [{ name: "demo", reason: "folder not found" }] }))).toBe(
            "No matches in the projects that could be searched. Couldn't search: demo."
        )
    })
})

describe("markParts", () => {
    it("marks every case-insensitive occurrence, keeping the line's own case", () => {
        expect(markParts("Needle and needle", "needle")).toEqual([
            { text: "Needle", hit: true },
            { text: " and ", hit: false },
            { text: "needle", hit: true }
        ])
    })
    it("returns the text whole when nothing matches", () => {
        expect(markParts("hay", "needle")).toEqual([{ text: "hay", hit: false }])
    })
})
