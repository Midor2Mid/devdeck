import { describe, it, expect } from "vitest"
import { parseDiffRows } from "../src/renderer/src/diffComments"
import {
    relPath,
    relKey,
    isDiffHeader,
    gutterDigits,
    changeWord,
    changeLetter,
    changeKey,
    changeFor,
    changedDirs,
    isNotARepo
} from "../src/renderer/src/changesView"

const PATCH = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 4171549..a29bb0e 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -10,4 +10,5 @@ function f() {",
    " const a = 1",
    "--- not a header, a removed line",
    "+++ not a header, an added line",
    "+const c = 4",
    " return a",
    "\\ No newline at end of file",
    ""
].join("\n")

describe("isDiffHeader", () => {
    const rows = parseDiffRows(PATCH)

    it("hides the four git header lines above the first hunk", () => {
        expect(rows.slice(0, 4).map(isDiffHeader)).toEqual([true, true, true, true])
    })

    it("keeps the hunk header, every hunk line and the no-newline marker", () => {
        expect(rows.slice(4).some(isDiffHeader)).toBe(false)
        // Inside a hunk, "--- " and "+++ " are file content, not headers.
        expect(rows[6]).toMatchObject({ kind: "del", oldLine: 11 })
        expect(rows[7]).toMatchObject({ kind: "add", newLine: 11 })
    })

    it("hides new-file headers too, and keeps what the diff bar does not say", () => {
        const rows2 = parseDiffRows(
            [
                "diff --git a/n.ts b/n.ts",
                "new file mode 100644",
                "index 0000000..e69de29",
                "Binary files /dev/null and b/n.ts differ",
                "rename from old.ts"
            ].join("\n")
        )
        expect(rows2.map(isDiffHeader)).toEqual([true, true, true, false, false])
    })
})

describe("hunk line numbering for the gutter", () => {
    const rows = parseDiffRows(PATCH)

    it("gives context rows both numbers and +/- rows one", () => {
        expect(rows[5]).toMatchObject({ oldLine: 10, newLine: 10 })
        expect(rows[6].newLine).toBeUndefined()
        expect(rows[7].oldLine).toBeUndefined()
        expect(rows[9]).toMatchObject({ oldLine: 12, newLine: 13 })
    })

    it("sizes the gutter to the widest number, at least two digits", () => {
        expect(gutterDigits(rows)).toBe(2)
        expect(gutterDigits(parseDiffRows("@@ -998,3 +1000,3 @@\n a\n b\n c"))).toBe(4)
        expect(gutterDigits([])).toBe(2)
    })
})

describe("changeWord / changeLetter", () => {
    it("says new for untracked and added, and names the rest in words", () => {
        expect(changeWord("Untracked")).toBe("new")
        expect(changeWord("Added")).toBe("new")
        expect(changeWord("Modified")).toBe("modified")
        expect(changeWord("Deleted")).toBe("deleted")
        expect(changeWord("Renamed")).toBe("renamed")
        expect(changeWord("Changed")).toBe("changed")
    })

    it("has one letter per word for the tree", () => {
        expect(changeLetter("Untracked")).toBe("N")
        expect(changeLetter("Modified")).toBe("M")
        expect(changeLetter("Deleted")).toBe("D")
        expect(changeLetter("Changed")).toBe("•")
    })
})

describe("changeKey / changeFor", () => {
    const byKey = new Map([
        [changeKey("src/App.tsx"), "Modified"],
        [changeKey("build/"), "Untracked"],
        [changeKey("old.ts -> lib/new.ts"), "Renamed"]
    ])

    it("matches case- and slash-insensitively", () => {
        expect(changeFor(byKey, "src\\app.tsx")).toBe("Modified")
        expect(changeFor(byKey, "lib/new.ts")).toBe("Renamed")
        expect(changeFor(byKey, "src/other.ts")).toBeUndefined()
    })

    it("marks what is inside an untracked directory, and only that", () => {
        expect(changeFor(byKey, "build/out/x.js")).toBe("Untracked")
        expect(changeFor(byKey, "src/App.tsx/x")).toBeUndefined()
    })
})

describe("changedDirs / isNotARepo", () => {
    it("lists every folder above a changed path", () => {
        expect([...changedDirs(["src/a/b.ts", "src/c.ts", "top.ts"])].sort()).toEqual(["src", "src/a"])
    })

    it("tells a plain folder from a failed read", () => {
        expect(isNotARepo("fatal: not a git repository (or any of the parent directories): .git")).toBe(true)
        expect(isNotARepo("fatal: Unable to create '.git/index.lock': File exists.")).toBe(false)
    })
})

describe("relPath / relKey", () => {
    it("matches a forward-slash project against the backslash paths readDir returns", () => {
        expect(relPath("C:/Users/me/alpha-web", "C:\\Users\\me\\alpha-web\\src\\App.tsx")).toBe("src/App.tsx")
        expect(relKey("C:/Users/me/alpha-web", "C:\\Users\\me\\alpha-web\\README.md")).toBe("readme.md")
    })

    it("matches the other way round, and ignores case and a trailing slash", () => {
        expect(relPath("C:\\Users\\Me\\alpha-web\\", "c:/users/me/alpha-web/Notes.md")).toBe("Notes.md")
    })

    it("keeps the entry's own case for an @path reference", () => {
        expect(relPath("c:/proj", "C:\\Proj\\Src\\Main.TS")).toBe("Src/Main.TS")
    })

    it("does not read a sibling folder with the same prefix as inside the project", () => {
        expect(relPath("C:/proj", "C:/proj-2/x.ts")).toBeUndefined()
        expect(relKey("C:/proj", "D:/elsewhere/x.ts")).toBeUndefined()
    })

    it("gives the root itself as empty", () => {
        expect(relPath("C:/proj", "C:\\proj")).toBe("")
    })
})

import { splitChangePath, changeTag, rowStat, changesTotal, changesGate, refusalAnswer, retargetChanges, NEEDS_MESSAGE } from "../src/renderer/src/changesView"

describe("splitChangePath", () => {
    it("keeps the file name whole and the directory separate", () => {
        expect(splitChangePath("src/components/Component1WithALongName.tsx")).toEqual({
            dir: "src/components/",
            base: "Component1WithALongName.tsx"
        })
        expect(splitChangePath("README.md")).toEqual({ dir: "", base: "README.md" })
    })
})

describe("changeTag", () => {
    it("leaves modified unmarked and words the rest", () => {
        expect(changeTag("Modified")).toBe("")
        expect(changeTag("Untracked")).toBe("new")
        expect(changeTag("Deleted")).toBe("deleted")
    })
})

describe("rowStat", () => {
    it("shows nothing before the read and nothing per row after a failed one", () => {
        expect(rowStat(undefined, "a")).toBeNull()
        expect(rowStat(null, "a")).toBeNull()
    })
    it("says ? for a file the count did not cover - never a blank that reads as zero", () => {
        expect(rowStat({}, "a")?.text).toBe("?")
        expect(rowStat({ a: null }, "a")?.text).toBe("?")
    })
    it("shows counts and binary", () => {
        expect(rowStat({ a: { add: 3, del: 1 } }, "a")?.text).toBe("+3 −1")
        expect(rowStat({ a: "binary" }, "a")?.text).toBe("binary")
    })
})

describe("changesTotal", () => {
    it("is files only until counted, and says when counting failed", () => {
        expect(changesTotal(["a", "b"], undefined)).toEqual({ text: "2 files" })
        expect(changesTotal(["a"], null).text).toBe("1 file · lines not counted")
    })
    it("sums the counted files and flags a partial total", () => {
        expect(changesTotal(["a", "b", "c"], { a: { add: 3, del: 1 }, b: { add: 1, del: 0 }, c: "binary" })).toEqual({
            text: "3 files · +4 −1"
        })
        const partial = changesTotal(["a", "b"], { a: { add: 3, del: 1 }, b: null })
        expect(partial.text).toBe("2 files · +3 −1 · some not counted")
        expect(partial.tip).toBe("1 file could not be counted")
    })
})

describe("changesGate", () => {
    const base = { folderMissing: false, files: [1] as unknown[] | null, msg: "fix", busy: false }
    it("is all on with changes and a message", () => {
        expect(changesGate(base)).toEqual({ ai: null, commit: null })
    })
    it("names why Commit is off", () => {
        expect(changesGate({ ...base, msg: " " }).commit).toBe("Type a commit message first")
        expect(changesGate({ ...base, busy: true }).commit).toBe("Wait for the last git action to finish")
    })
    it("gates on a clean tree but never on an unread one", () => {
        expect(changesGate({ ...base, files: [] }).ai).toMatch(/working tree is clean/)
        expect(changesGate({ ...base, files: null })).toEqual({ ai: null, commit: null })
    })
    it("gates everything on a missing folder", () => {
        const g = changesGate({ ...base, folderMissing: true })
        expect(g.ai).toMatch(/folder isn't there/)
        expect(g.commit).toBe(g.ai)
    })
})

describe("refusalAnswer", () => {
    it("goes to the message box when the message is the only thing missing", () => {
        const g = changesGate({ folderMissing: false, files: [{}], msg: " ", busy: false })
        expect(g.commit).toBe(NEEDS_MESSAGE)
        expect(refusalAnswer(g.commit)).toBe("focus")
    })
    it("says the reason when the fix is not on screen", () => {
        expect(refusalAnswer(changesGate({ folderMissing: true, files: null, msg: "x", busy: false }).commit)).toBe("toast")
        expect(refusalAnswer(changesGate({ folderMissing: false, files: [], msg: "x", busy: false }).ai)).toBe("toast")
    })
    it("is null when nothing is refused", () => {
        expect(refusalAnswer(null)).toBeNull()
    })
})

describe("retargetChanges", () => {
    it("moves a window on the old folder to the located one", () => {
        expect(retargetChanges({ cwd: "C:\\old\\proj", label: "proj" }, "c:/old/proj", "D:/new/proj")).toEqual({
            cwd: "D:/new/proj",
            label: "proj"
        })
    })
    it("leaves a window on another folder, and no window, alone", () => {
        const t = { cwd: "C:/other", label: "o" }
        expect(retargetChanges(t, "C:/old", "D:/new")).toBe(t)
        expect(retargetChanges(null, "C:/old", "D:/new")).toBeNull()
    })
})

import { sliceChangeRows, changeRowPlan, CHANGE_ROW_CAP, CHANGE_ROW_SLACK, CHANGE_ROW_WINDOW } from "../src/renderer/src/changesView"

describe("sliceChangeRows", () => {
    const rows = (n: number, staged: number[] = []): { staged: boolean }[] =>
        Array.from({ length: n }, (_, i) => ({ staged: staged.includes(i) }))
    const drawn = (s: ReturnType<typeof sliceChangeRows>): number[] =>
        changeRowPlan(s).flatMap((r) => ("index" in r ? [r.index] : []))

    it("draws a short list whole", () => {
        expect(sliceChangeRows(rows(40), CHANGE_ROW_CAP)).toEqual({ head: 40, window: null, gap: 0, hidden: 0, hiddenStaged: 0 })
    })

    it("cuts a long list at the cap and counts the staged files it hides", () => {
        const s = sliceChangeRows(rows(2959, [5, 400, 2958]), CHANGE_ROW_CAP)
        expect(s).toEqual({ head: 300, window: null, gap: 0, hidden: 2659, hiddenStaged: 2 })
    })

    it("never cuts off a remainder within the slack", () => {
        expect(sliceChangeRows(rows(CHANGE_ROW_CAP + CHANGE_ROW_SLACK), CHANGE_ROW_CAP).hidden).toBe(0)
        expect(sliceChangeRows(rows(CHANGE_ROW_CAP + CHANGE_ROW_SLACK + 1), CHANGE_ROW_CAP).hidden).toBe(CHANGE_ROW_SLACK + 1)
    })

    it("End on 2,959 files draws the head and a window at the end, not every row", () => {
        const s = sliceChangeRows(rows(2959, [10, 1000, 2950]), 300, 2958)
        expect(s.window).toEqual({ from: 2958 - CHANGE_ROW_WINDOW, to: 2959 })
        expect(s.gap).toBe(2958 - CHANGE_ROW_WINDOW - 300)
        expect(s.hidden).toBe(s.gap)
        // 1000 is in the gap; 2950 is drawn in the window; 10 in the head.
        expect(s.hiddenStaged).toBe(1)
        const d = drawn(s)
        expect(d.length).toBe(300 + CHANGE_ROW_WINDOW + 1)
        expect(d).toContain(2958)
        expect(changeRowPlan(s).filter((r) => "gap" in r)).toEqual([{ gap: s.gap }])
    })

    it("Down across the cut draws the next row with no gap, and a tail after it", () => {
        const s = sliceChangeRows(rows(2000), 300, 300)
        expect(s.window).toEqual({ from: 300, to: 300 + CHANGE_ROW_WINDOW + 1 })
        expect(s.gap).toBe(0)
        expect(s.hidden).toBe(2000 - (300 + CHANGE_ROW_WINDOW + 1))
        expect(drawn(s)).toEqual(Array.from({ length: 300 + CHANGE_ROW_WINDOW + 1 }, (_, i) => i))
    })

    it("a selection mid-list is drawn with its neighbours, in index order", () => {
        const s = sliceChangeRows(rows(2000, [1000, 1500]), 300, 1000)
        expect(s.window).toEqual({ from: 1000 - CHANGE_ROW_WINDOW, to: 1000 + CHANGE_ROW_WINDOW + 1 })
        expect(s.hidden).toBe(2000 - 300 - (2 * CHANGE_ROW_WINDOW + 1))
        expect(s.hiddenStaged).toBe(1)
        const d = drawn(s)
        expect(d).toEqual([...d].sort((a, b) => a - b))
    })

    it("Home, a selection inside the head, and Show all draw no window", () => {
        expect(sliceChangeRows(rows(2000), 300, 0).window).toBeNull()
        expect(sliceChangeRows(rows(2000), 300, -1).head).toBe(300)
        expect(sliceChangeRows(rows(2000), Infinity, 1999)).toEqual({ head: 2000, window: null, gap: 0, hidden: 0, hiddenStaged: 0 })
    })
})
