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
