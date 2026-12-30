import { describe, it, expect, vi } from "vitest"
import { editorErrorText, editorSaveErrorText, joinBom, settleDirtyClose, shortFileName, splitBom } from "../src/renderer/src/editorFile"

describe("UTF-8 BOM round trip", () => {
    it("strips a leading BOM into a flag, and puts it back on save", () => {
        const disk = "\uFEFFhello\r\nworld"
        const { text, bom } = splitBom(disk)
        expect(text).toBe("hello\r\nworld")
        expect(bom).toBe(true)
        expect(joinBom(text, bom)).toBe(disk)
    })
    it("leaves a file without a BOM byte-for-byte alone", () => {
        expect(splitBom("hello")).toEqual({ text: "hello", bom: false })
        expect(joinBom("hello", false)).toBe("hello")
        expect(joinBom("hello", undefined)).toBe("hello")
    })
    it("only strips the leading mark, and never doubles it", () => {
        expect(splitBom("a\uFEFFb").text).toBe("a\uFEFFb")
        expect(joinBom("\uFEFFx", true)).toBe("\uFEFFx")
    })
    it("an emptied BOM file still saves its BOM", () => {
        expect(joinBom("", true)).toBe("\uFEFF")
    })
})

describe("editorErrorText", () => {
    const wrap = (m: string): Error => new Error(`Error invoking remote method 'fs:read': Error: ${m}`)
    it("drops Electron's IPC wrapper", () => {
        expect(editorErrorText(wrap("EACCES: permission denied"))).toBe("EACCES: permission denied")
    })
    it("names the next step for a file over the size limit", () => {
        expect(editorErrorText(wrap("File too large to open (2216 KB)."), "big.log")).toBe(
            "big.log is 2216 KB, over the editor's 2 MB limit. Open it in another editor."
        )
    })
    it("names the next step for a binary file", () => {
        expect(editorErrorText(wrap("Binary file - not opened in the text editor."), "a.png")).toMatch(
            /^a\.png is a binary file.*Open it in/
        )
    })
    it("falls back to a sentence when the error is empty", () => {
        expect(editorErrorText(new Error(""))).toBe("Couldn't open this file.")
    })
})

describe("settleDirtyClose", () => {
    it("closes a clean tab without asking", async () => {
        const ask = vi.fn()
        expect(await settleDirtyClose(false, ask, vi.fn())).toBe(true)
        expect(ask).not.toHaveBeenCalled()
    })
    it("a dirty tab needs an answer: Cancel keeps it", async () => {
        const save = vi.fn()
        expect(await settleDirtyClose(true, async () => "cancel", save)).toBe(false)
        expect(save).not.toHaveBeenCalled()
    })
    it("Discard closes without saving", async () => {
        const save = vi.fn()
        expect(await settleDirtyClose(true, async () => "alt", save)).toBe(true)
        expect(save).not.toHaveBeenCalled()
    })
    it("Save and close closes only when the save went through", async () => {
        expect(await settleDirtyClose(true, async () => "confirm", async () => true)).toBe(true)
        expect(await settleDirtyClose(true, async () => "confirm", async () => false)).toBe(false)
    })
})

describe("shortFileName", () => {
    it("leaves a name that fits alone", () => {
        expect(shortFileName("index.ts")).toBe("index.ts")
    })
    it("cuts the middle of a long name, keeping its start and extension", () => {
        const long = "a-very-long-component-name-that-goes-on-and-on.test.tsx"
        const out = shortFileName(long)
        expect([...out].length).toBe(40)
        expect(out.startsWith("a-very-long")).toBe(true)
        expect(out.endsWith(".test.tsx")).toBe(true)
        expect(out).toContain("…")
    })
})

describe("editorSaveErrorText", () => {
    const wrap = (m: string): Error => new Error(`Error invoking remote method 'fs:write': Error: ${m}`)
    const tmp = "'C:\\p\\readonly.txt.36992.be84e2f0.tmp' -> 'C:\\p\\readonly.txt'"
    it.each(["EPERM", "EACCES", "EROFS"])("%s says read-only and keeps the temp name out", (code) => {
        const t = editorSaveErrorText(wrap(`${code}: operation not permitted, rename ${tmp}`), "readonly.txt")
        expect(t).toMatch(/^readonly\.txt is read-only or locked, so it was not saved\. Your edits are still in the tab/)
        expect(t).not.toMatch(/\.tmp|EPERM|EACCES|EROFS/)
    })
    it("EBUSY names the other program", () => {
        expect(editorSaveErrorText(wrap("EBUSY: resource busy or locked, open 'x'"), "a.ts")).toBe(
            "a.ts is open in another program, so it was not saved. Your edits are still in the tab."
        )
    })
    it("ENOSPC names the disk", () => {
        expect(editorSaveErrorText(wrap("ENOSPC: no space left on device"), "a.ts")).toMatch(/^The disk is full, so a\.ts was not saved/)
    })
    it("ENOENT names the folder", () => {
        expect(editorSaveErrorText(wrap("ENOENT: no such file or directory, open 'x'"), "a.ts")).toMatch(/^a\.ts's folder no longer exists/)
    })
    it("passes an unknown error through unwrapped", () => {
        expect(editorSaveErrorText(wrap("Something odd"))).toBe("Something odd")
    })
})
