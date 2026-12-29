import { describe, it, expect } from "vitest"
import { stripKey, treeKey, type TreeRow } from "../src/renderer/src/roving"

describe("stripKey", () => {
    it("moves with the arrows, wrapping at both ends", () => {
        expect(stripKey("ArrowRight", 0, 3)).toEqual({ kind: "focus", index: 1 })
        expect(stripKey("ArrowRight", 2, 3)).toEqual({ kind: "focus", index: 0 })
        expect(stripKey("ArrowLeft", 0, 3)).toEqual({ kind: "focus", index: 2 })
    })
    it("jumps with Home and End, and closes with Delete", () => {
        expect(stripKey("Home", 2, 3)).toEqual({ kind: "focus", index: 0 })
        expect(stripKey("End", 0, 3)).toEqual({ kind: "focus", index: 2 })
        expect(stripKey("Delete", 1, 3)).toEqual({ kind: "close", index: 1 })
    })
    it("leaves other keys, and focus outside the strip, alone", () => {
        expect(stripKey("a", 0, 3)).toBeNull()
        expect(stripKey("ArrowRight", -1, 3)).toBeNull()
        expect(stripKey("ArrowRight", 0, 0)).toBeNull()
    })
})

describe("treeKey", () => {
    // src/ (open) > a.ts, lib/ (closed); README.md
    const rows: TreeRow[] = [
        { level: 1, expanded: true },
        { level: 2 },
        { level: 2, expanded: false },
        { level: 1 }
    ]
    it("moves up and down the visible rows, stopping at the ends", () => {
        expect(treeKey("ArrowDown", rows, 0)).toEqual({ kind: "focus", index: 1 })
        expect(treeKey("ArrowDown", rows, 3)).toBeNull()
        expect(treeKey("ArrowUp", rows, 0)).toBeNull()
        expect(treeKey("End", rows, 0)).toEqual({ kind: "focus", index: 3 })
    })
    it("Right opens a closed folder, then steps into an open one", () => {
        expect(treeKey("ArrowRight", rows, 2)).toEqual({ kind: "toggle", index: 2 })
        expect(treeKey("ArrowRight", rows, 0)).toEqual({ kind: "focus", index: 1 })
        expect(treeKey("ArrowRight", rows, 1)).toBeNull()
    })
    it("Left closes an open folder, else steps out to the parent", () => {
        expect(treeKey("ArrowLeft", rows, 0)).toEqual({ kind: "toggle", index: 0 })
        expect(treeKey("ArrowLeft", rows, 1)).toEqual({ kind: "focus", index: 0 })
        expect(treeKey("ArrowLeft", rows, 2)).toEqual({ kind: "focus", index: 0 })
        expect(treeKey("ArrowLeft", rows, 3)).toBeNull()
    })
    it("Enter and Space open a file and toggle a folder", () => {
        expect(treeKey("Enter", rows, 1)).toEqual({ kind: "open", index: 1 })
        expect(treeKey(" ", rows, 2)).toEqual({ kind: "toggle", index: 2 })
    })
})
