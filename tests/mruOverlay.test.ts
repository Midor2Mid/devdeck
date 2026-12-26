import { describe, it, expect } from "vitest"
import { MRU_OVERLAY_DELAY_MS, mruRows, parentFolder } from "../src/renderer/src/mruOverlay"

describe("parentFolder", () => {
    it("names the folder that contains the project, either separator", () => {
        expect(parentFolder("D:/work/api")).toBe("work")
        expect(parentFolder("C:\\Users\\me\\scratch\\api")).toBe("scratch")
        expect(parentFolder("/home/me/api/")).toBe("me")
    })

    it("gives the drive for a project at a drive root", () => {
        expect(parentFolder("D:/api")).toBe("D:")
    })

    it("says nothing rather than inventing a parent", () => {
        expect(parentFolder("api")).toBeNull()
        expect(parentFolder("")).toBeNull()
    })
})

describe("mruRows", () => {
    const P = (id: string): { id: string } => ({ id })

    it("keeps walk order and points at the selected id", () => {
        expect(mruRows(["a", "b", "c"], 1, [P("c"), P("a"), P("b")])).toEqual({
            rows: [P("a"), P("b"), P("c")],
            selected: 1
        })
    })

    it("drops a removed project and re-points the selection past it", () => {
        expect(mruRows(["a", "gone", "c"], 2, [P("a"), P("c")])).toEqual({ rows: [P("a"), P("c")], selected: 1 })
    })

    it("selects nothing when the selected project itself was removed", () => {
        expect(mruRows(["a", "gone"], 1, [P("a")]).selected).toBeNull()
    })
})

it("waits long enough that a quick tap never paints the overlay", () => {
    // A deliberate tap-and-release is ~60-120ms; the decision was ~150ms.
    expect(MRU_OVERLAY_DELAY_MS).toBe(150)
})
