import { describe, it, expect } from "vitest"
import { nextLayoutName, cleanLayoutName, MAX_LAYOUT_NAME } from "../src/renderer/src/layoutPresets"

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
