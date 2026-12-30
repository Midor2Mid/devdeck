import { describe, it, expect } from "vitest"
import { parseDiffRows } from "../src/renderer/src/diffComments"
import { sliceDiffRows, DIFF_ROW_CAP } from "../src/renderer/src/changesView"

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
        expect(sliceDiffRows(rows, 2000, [10_004]).shown).toBe(10_005)
    })

    it("ignores out-of-range and non-integer rows to show", () => {
        expect(sliceDiffRows(rows, 2000, [-1, 99_999, NaN, 2500.5]).shown).toBe(2000)
    })

    it("does not cut when only hidden git headers would be left", () => {
        // Cap 2 on a patch whose first rows are headers: rows past the cut
        // include drawn lines, so it cuts. A cut that leaves only headers
        // behind would promise "0 more lines": it mounts them instead.
        const r = parseDiffRows(["diff --git a/a b/a", "index 1..2 100644", "--- a/a", "+++ b/a"].join("\n"))
        expect(sliceDiffRows(r, 1)).toEqual({ shown: r.length, hiddenLines: 0 })
    })

    it("treats a growing cap as Show more", () => {
        expect(sliceDiffRows(rows, 4000).hiddenLines).toBe(6005)
        expect(sliceDiffRows(rows, Infinity)).toEqual({ shown: 10_005, hiddenLines: 0 })
    })
})
