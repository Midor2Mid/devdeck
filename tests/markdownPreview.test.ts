import { describe, it, expect } from "vitest"
import {
    MD_PREVIEW_MAX_CHARS,
    MD_SETTLE_MS,
    effectiveMdMode,
    pickMdMode,
    isLargeMarkdown,
    needsPreview,
    settleDelay,
    wordStats
} from "../src/renderer/src/markdownPreview"

describe("markdown preview size rule", () => {
    it("treats a README-sized file as ordinary and a 300 KB+ file as large", () => {
        expect(isLargeMarkdown(200_000)).toBe(false)
        expect(isLargeMarkdown(MD_PREVIEW_MAX_CHARS)).toBe(false)
        expect(isLargeMarkdown(MD_PREVIEW_MAX_CHARS + 1)).toBe(true)
    })

    it("keeps the user's mode for a file that is not held", () => {
        expect(effectiveMdMode("split", false)).toBe("split")
        expect(effectiveMdMode("preview", false)).toBe("preview")
        expect(effectiveMdMode("edit", false)).toBe("edit")
    })

    it("shows a held (opened large, no mode picked yet) file in Edit", () => {
        expect(effectiveMdMode("split", true)).toBe("edit")
        expect(effectiveMdMode("preview", true)).toBe("edit")
    })

    it("computes the preview only when it is on screen", () => {
        expect(needsPreview("edit")).toBe(false)
        expect(needsPreview("split")).toBe(true)
        expect(needsPreview("preview")).toBe(true)
    })
})

describe("settleDelay", () => {
    it("waits while typing in the same file", () => {
        expect(settleDelay("a.md", "a.md", true)).toBe(MD_SETTLE_MS)
    })
    it("takes a newly shown file at once", () => {
        expect(settleDelay("a.md", "b.md", true)).toBe(0)
        expect(settleDelay(null, "a.md", false)).toBe(0)
    })
    it("takes a clean buffer (reloaded from disk) at once", () => {
        expect(settleDelay("a.md", "a.md", false)).toBe(0)
    })
})

describe("pickMdMode", () => {
    it("leaves the panel mode and the hold alone when Edit is clicked on a held file", () => {
        // Panel is Split; the held file shows Edit. Clicking Edit must neither
        // turn every other Markdown tab's preview off nor flip this one to Split.
        expect(pickMdMode("split", true, "edit")).toEqual({ mode: "split", held: true })
    })
    it("makes any other pick on a held file the panel mode", () => {
        expect(pickMdMode("split", true, "preview")).toEqual({ mode: "preview", held: false })
        expect(pickMdMode("preview", true, "split")).toEqual({ mode: "split", held: false })
    })
    it("is the panel mode for a file that is not held", () => {
        expect(pickMdMode("split", false, "edit")).toEqual({ mode: "edit", held: false })
    })
})

describe("wordStats", () => {
    it("counts words across any whitespace", () => {
        expect(wordStats("  one two\n\nthree\tfour  ")).toEqual({ words: 4, minutes: 1 })
    })
    it("reads an empty file as zero words", () => {
        expect(wordStats("").words).toBe(0)
        expect(wordStats(" \n ").words).toBe(0)
    })
    it("rounds reading time at 200 words a minute", () => {
        expect(wordStats("w ".repeat(1000)).minutes).toBe(5)
    })
})
