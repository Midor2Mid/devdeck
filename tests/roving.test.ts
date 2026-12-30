import { describe, it, expect } from "vitest"
import { listKey, radioKey, radioMove, stripKey, treeKey, type TreeRow } from "../src/renderer/src/roving"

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

describe("listKey (Settings nav)", () => {
    it("moves with Up/Down, wrapping at both ends", () => {
        expect(listKey("ArrowDown", 0, 3)).toBe(1)
        expect(listKey("ArrowDown", 2, 3)).toBe(0)
        expect(listKey("ArrowUp", 0, 3)).toBe(2)
    })
    it("jumps with Home and End", () => {
        expect(listKey("Home", 2, 3)).toBe(0)
        expect(listKey("End", 0, 3)).toBe(2)
    })
    it("leaves other keys, and Left/Right, to the page", () => {
        expect(listKey("ArrowRight", 0, 3)).toBeNull()
        expect(listKey("Delete", 0, 3)).toBeNull()
        expect(listKey("Tab", 0, 3)).toBeNull()
    })
    it("does nothing for an empty list or focus outside it", () => {
        expect(listKey("ArrowDown", 0, 0)).toBeNull()
        expect(listKey("ArrowDown", -1, 3)).toBeNull()
    })
})

describe("radioKey", () => {
    it("moves on both axes, wrapping, as a native radio group", () => {
        expect(radioKey("ArrowDown", 0, 3)).toBe(1)
        expect(radioKey("ArrowRight", 2, 3)).toBe(0)
        expect(radioKey("ArrowUp", 0, 3)).toBe(2)
        expect(radioKey("ArrowLeft", 1, 3)).toBe(0)
    })
    it("jumps with Home and End and ignores other keys", () => {
        expect(radioKey("Home", 2, 3)).toBe(0)
        expect(radioKey("End", 0, 3)).toBe(2)
        expect(radioKey(" ", 0, 3)).toBeNull()
        expect(radioKey("ArrowDown", -1, 3)).toBeNull()
        expect(radioKey("ArrowDown", 0, 0)).toBeNull()
    })
})

describe("radioMove", () => {
    it("focus-only mode moves without choosing (Network, Device expiry)", () => {
        expect(radioMove("ArrowDown", 0, 3, false)).toEqual({ index: 1, choose: false })
        expect(radioMove("End", 0, 3, false)).toEqual({ index: 2, choose: false })
        expect(radioMove("Home", 2, 3, false)).toEqual({ index: 0, choose: false })
    })
    it("follow mode chooses as it moves, and other keys are not the group's", () => {
        expect(radioMove("ArrowUp", 0, 3, true)).toEqual({ index: 2, choose: true })
        // Space and Enter are left to the button's own click.
        expect(radioMove(" ", 0, 3, false)).toBeNull()
        expect(radioMove("Enter", 0, 3, false)).toBeNull()
    })
})
