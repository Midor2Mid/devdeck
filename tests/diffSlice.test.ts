import { describe, it, expect } from "vitest"
import { parseDiffRows } from "../src/renderer/src/diffComments"
import { sliceDiffRows, DIFF_ROW_CAP, DIFF_ROW_SLACK } from "../src/renderer/src/changesView"

/** A one-file patch: 4 git header rows, one hunk header, then `n` added lines. */
function bigPatch(n: number): string {
    const lines = ["diff --git a/x.ts b/x.ts", "index 1111111..2222222 100644", "--- a/x.ts", "+++ b/x.ts", `@@ -0,0 +1,${n} @@`]
    for (let i = 0; i < n; i++) lines.push(`+line ${i}`)
    return lines.join("\n")
}

describe("sliceDiffRows", () => {
    const rows = parseDiffRows(bigPatch(10_000)) // 10,005 rows, 10,001 drawn

    it("mounts the first cap rows and counts the drawn lines past the cut", () => {
        expect(rows.length).toBe(10_005)
        expect(sliceDiffRows(rows, DIFF_ROW_CAP)).toEqual({ shown: 2000, hiddenLines: 8005 })
    })

    it("mounts everything when the diff is under the cap", () => {
        const small = parseDiffRows(bigPatch(10))
        expect(sliceDiffRows(small, DIFF_ROW_CAP)).toEqual({ shown: small.length, hiddenLines: 0 })
    })

    it("widens the cut to include a comment's row past the cap, keeping absolute indices", () => {
        expect(sliceDiffRows(rows, 2000, [5000])).toEqual({ shown: 5001, hiddenLines: 5004 })
        // Rows inside the cap change nothing.
        expect(sliceDiffRows(rows, 2000, [10, 1999])).toEqual({ shown: 2000, hiddenLines: 8005 })
        // Past the cap, within the slack of the end: everything is drawn.
        expect(sliceDiffRows(rows, 2000, [10_004])).toEqual({ shown: 10_005, hiddenLines: 0 })
    })

    it("ignores out-of-range and non-integer rows to show", () => {
        expect(sliceDiffRows(rows, 2000, [-1, 99_999, NaN, 2500.5]).shown).toBe(2000)
    })

    it("does not cut off a remainder within the slack", () => {
        // A 1k+1k rewrite is 2,005 rows: cut at 2,000 it would end on "5 more lines".
        const r2k = parseDiffRows(bigPatch(2000))
        expect(sliceDiffRows(r2k, DIFF_ROW_CAP)).toEqual({ shown: r2k.length, hiddenLines: 0 })
        const edge = parseDiffRows(bigPatch(DIFF_ROW_CAP + DIFF_ROW_SLACK - 5)) // n + 5 rows: hides exactly the slack
        expect(sliceDiffRows(edge, DIFF_ROW_CAP).hiddenLines).toBe(0)
        const over = parseDiffRows(bigPatch(DIFF_ROW_CAP + DIFF_ROW_SLACK - 4))
        expect(sliceDiffRows(over, DIFF_ROW_CAP)).toEqual({ shown: 2000, hiddenLines: DIFF_ROW_SLACK + 1 })
    })

    it("does not cut when only hidden git headers would be left", () => {
        const r = parseDiffRows(["diff --git a/a b/a", "index 1..2 100644", "--- a/a", "+++ b/a"].join("\n"))
        expect(sliceDiffRows(r, 1)).toEqual({ shown: r.length, hiddenLines: 0 })
    })

    it("treats a growing cap as Show more", () => {
        expect(sliceDiffRows(rows, 4000).hiddenLines).toBe(6005)
        expect(sliceDiffRows(rows, Infinity)).toEqual({ shown: 10_005, hiddenLines: 0 })
    })
})
