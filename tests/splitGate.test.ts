import { describe, it, expect } from "vitest"
import { splitBlockedReason, zoomBlockedReason } from "../src/renderer/src/splitGate"

describe("splitBlockedReason", () => {
    it("allows a split in Tabs with a tab open", () => {
        expect(splitBlockedReason("tabs", true)).toBeNull()
    })

    it("refuses in Grid, with a reason that names the fix", () => {
        expect(splitBlockedReason("grid", true)).toMatch(/Switch to Tabs/)
    })

    it("refuses with nothing open", () => {
        expect(splitBlockedReason("tabs", false)).toMatch(/Open a terminal/)
    })
})

describe("zoomBlockedReason", () => {
    it("allows zoom on a split tab in Tabs", () => {
        expect(zoomBlockedReason("tabs", 2)).toBeNull()
    })

    it("says why it is off in Grid and on a single pane", () => {
        expect(zoomBlockedReason("grid", 3)).toMatch(/Tabs/)
        expect(zoomBlockedReason("tabs", 1)).toMatch(/one pane/)
    })
})
