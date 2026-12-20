import { describe, it, expect, vi } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// Mock Electron with a temp userData dir so projects.json lands somewhere real.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path")
    return { dir: fs.mkdtempSync(path.join(os.tmpdir(), "proj-")) }
})
vi.mock("electron", () => ({
    app: { getPath: () => h.dir },
    dialog: {},
    BrowserWindow: class {}
}))

import { addProjectByPath, listProjects, setMeta, setGroup, MAX_PROJECT_NAME } from "../src/main/projects"
import { basename } from "path"

const dirA = mkdtempSync(join(tmpdir(), "pa-"))

describe("projects ops", () => {
    it("adds a project by folder path and dedups", () => {
        const s1 = addProjectByPath(dirA)
        expect(s1.projects.length).toBe(1)
        expect(s1.projects[0].path).toBe(dirA)
        const s2 = addProjectByPath(dirA) // same path again
        expect(s2.projects.length).toBe(1)
    })

    it("sets and clears identity meta", () => {
        const id = addProjectByPath(dirA).projects[0].id
        const set = setMeta(id, { emoji: "🚀", color: "teal" })
        const p = set.projects.find((x) => x.id === id)!
        expect(p.emoji).toBe("🚀")
        expect(p.color).toBe("teal")
        const cleared = setMeta(id, { emoji: "", color: undefined })
        const p2 = cleared.projects.find((x) => x.id === id)!
        expect(p2.emoji).toBeUndefined()
        expect(p2.color).toBeUndefined()
    })

    it("renames a project, and a blank name restores the folder's name", () => {
        const id = addProjectByPath(dirA).projects[0].id
        const named = setMeta(id, { name: "  api (work)  " }).projects.find((x) => x.id === id)!
        expect(named.name).toBe("api (work)")
        expect(listProjects().projects.find((x) => x.id === id)!.name).toBe("api (work)")
        const reset = setMeta(id, { name: "   " }).projects.find((x) => x.id === id)!
        expect(reset.name).toBe(basename(dirA))
    })

    it("cleans a rename that arrives over IPC", () => {
        const id = addProjectByPath(dirA).projects[0].id
        const odd = setMeta(id, { name: "a\u0007b\nc" }).projects.find((x) => x.id === id)!
        expect(odd.name).toBe("abc")
        const long = setMeta(id, { name: "x".repeat(500) }).projects.find((x) => x.id === id)!
        expect(long.name.length).toBe(MAX_PROJECT_NAME)
        // Not a string: treated as blank, never stored as-is.
        const bad = setMeta(id, { name: 42 as unknown as string }).projects.find((x) => x.id === id)!
        expect(bad.name).toBe(basename(dirA))
    })

    it("pins and unpins, keeping the pin time when pinned twice", () => {
        const id = addProjectByPath(dirA).projects[0].id
        const first = setMeta(id, { pinned: true }).projects.find((x) => x.id === id)!.pinnedAt
        expect(typeof first).toBe("number")
        const again = setMeta(id, { pinned: true }).projects.find((x) => x.id === id)!.pinnedAt
        expect(again).toBe(first)
        const off = setMeta(id, { pinned: false }).projects.find((x) => x.id === id)!
        expect(off.pinnedAt).toBeUndefined()
    })

    it("leaves a legacy group alone when other meta changes", () => {
        // Groups were replaced by pins; existing data must round-trip.
        const id = addProjectByPath(dirA).projects[0].id
        setGroup(id, "legacy")
        setMeta(id, { emoji: "x", pinned: true, name: "renamed" })
        expect(listProjects().projects.find((x) => x.id === id)!.group).toBe("legacy")
    })

    it("ignores a path that isn't a directory", () => {
        const before = listProjects().projects.length
        addProjectByPath(join(h.dir, "nope-not-real"))
        expect(listProjects().projects.length).toBe(before)
    })
})
