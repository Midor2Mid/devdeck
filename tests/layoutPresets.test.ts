import { describe, it, expect } from "vitest"
import { nextLayoutName, cleanLayoutName, uniqueLayoutName, replaceLayoutMessage, MAX_LAYOUT_NAME } from "../src/renderer/src/layoutPresets"

describe("nextLayoutName", () => {
    it("starts at Layout 1", () => {
        expect(nextLayoutName([])).toBe("Layout 1")
    })

    it("never reissues a name still in use after a delete", () => {
        // The old count-based rule gave a second "Layout 3" here.
        expect(nextLayoutName(["Layout 1", "Layout 3"])).toBe("Layout 2")
        expect(nextLayoutName(["Layout 1", "Layout 2", "Layout 3"])).toBe("Layout 4")
    })

    it("ignores names the user chose", () => {
        expect(nextLayoutName(["Review", "Two agents"])).toBe("Layout 1")
    })
})

describe("cleanLayoutName", () => {
    it("trims and keeps a real name", () => {
        expect(cleanLayoutName("  Two agents + server ", "Layout 1")).toBe("Two agents + server")
    })

    it("falls back when blank or cancelled", () => {
        expect(cleanLayoutName("   ", "Layout 2")).toBe("Layout 2")
        expect(cleanLayoutName(null, "Layout 2")).toBe("Layout 2")
    })

    it("keeps it to one capped line", () => {
        expect(cleanLayoutName("a\nb", "x")).toBe("a b")
        expect(cleanLayoutName("y".repeat(200), "x")).toHaveLength(MAX_LAYOUT_NAME)
    })
})

describe("uniqueLayoutName", () => {
    it("keeps a free name and suffixes a taken one", () => {
        expect(uniqueLayoutName("Review", ["Other"])).toBe("Review")
        expect(uniqueLayoutName("Review", ["Review"])).toBe("Review 2")
        expect(uniqueLayoutName("Review", ["Review", "Review 2"])).toBe("Review 3")
    })
})

describe("replaceLayoutMessage", () => {
    const base = { projectName: "api", presetName: "Two", ringCap: 5 }

    it("names the running agents that will close", () => {
        expect(replaceLayoutMessage({ ...base, panes: 3, runningAgents: 2 })).toContain(
            "This closes 3 panes, including 2 running agent sessions."
        )
        expect(replaceLayoutMessage({ ...base, panes: 1, runningAgents: 0 })).toContain("none of them a running agent")
    })

    it("does not promise more reopening than the ring holds", () => {
        expect(replaceLayoutMessage({ ...base, panes: 5, runningAgents: 1 })).toContain("reopen them one at a time")
        const many = replaceLayoutMessage({ ...base, panes: 8, runningAgents: 3 })
        expect(many).toContain("Only the last 5 can be reopened")
        expect(many).not.toContain("reopen them")
    })
})
