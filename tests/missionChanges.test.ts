import { describe, it, expect } from "vitest"
import { changesView, rememberChanges, rememberedChanges } from "../src/renderer/src/missionChanges"

const projects = [{ id: "ux3" }, { id: "demo" }]

describe("changesView", () => {
    it("says Checking only when a project has never been answered", () => {
        expect(changesView(projects, { ux3: 0 }, { ux3: true })).toEqual({ kind: "checking" })
    })
    it("keeps a known count while it is re-read, and says so", () => {
        expect(changesView(projects, { ux3: 2, demo: 0 }, {})).toEqual({
            kind: "rows",
            rows: [{ id: "ux3", text: "2 changed files", rechecking: true }]
        })
        expect(changesView(projects, { ux3: 2, demo: 0 }, { ux3: true, demo: true })).toEqual({
            kind: "rows",
            rows: [{ id: "ux3", text: "2 changed files", rechecking: false }]
        })
    })
    it("keeps a failed read apart from zero", () => {
        expect(changesView(projects, { ux3: null, demo: 0 }, { ux3: true, demo: true })).toEqual({
            kind: "rows",
            rows: [{ id: "ux3", text: "couldn't check for changes", rechecking: false }]
        })
    })
    it("says a clean set is clean, rechecking while any answer is old", () => {
        expect(changesView(projects, { ux3: 0, demo: 0 }, { ux3: true })).toEqual({ kind: "none", rechecking: true })
        expect(changesView(projects, { ux3: 0, demo: 0 }, { ux3: true, demo: true })).toEqual({
            kind: "none",
            rechecking: false
        })
    })
})

describe("rememberedChanges", () => {
    it("hands a new mount the last answers, as a copy", () => {
        rememberChanges("ux3", 2)
        rememberChanges("demo", null)
        const seeded = rememberedChanges()
        expect(seeded).toMatchObject({ ux3: 2, demo: null })
        seeded.ux3 = 9
        expect(rememberedChanges().ux3).toBe(2)
    })
})

import { goneProjectsKey } from "../src/renderer/src/missionChanges"

describe("a project whose folder is gone", () => {
    it("leaves Uncommitted changes instead of reading as couldn't check", () => {
        const gone = new Set(["demo"])
        expect(changesView(projects, { ux3: 2, demo: null }, { ux3: true, demo: true }, { folderMissing: gone })).toEqual({
            kind: "rows",
            rows: [{ id: "ux3", text: "2 changed files", rechecking: false }]
        })
        expect(changesView(projects, { ux3: 0, demo: null }, { ux3: true, demo: true }, { folderMissing: gone })).toEqual({
            kind: "none",
            rechecking: false
        })
    })
    it("is known from the folder probe or git's headline", () => {
        expect(goneProjectsKey(projects, { demo: "missing" }, {})).toBe("demo")
        expect(goneProjectsKey(projects, {}, { ux3: { kind: "no-folder" }, demo: { kind: "ok" } })).toBe("ux3")
        expect(goneProjectsKey(projects, { ux3: "ok" }, { demo: null })).toBe("")
    })
})
