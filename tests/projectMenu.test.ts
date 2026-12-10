import { describe, it, expect } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { projectContextMenu } from "../src/renderer/src/projectMenu"

// The topbar caret and the deck strip label open this one menu, so every
// per-project setting has to be reachable from it.
describe("projectContextMenu", () => {
    it("lists every per-project setting", () => {
        useStore.setState({
            projects: [{ id: "p1", name: "app", path: "D:/app", addedAt: 1 }],
            tabsByProject: {}
        })
        const labels = projectContextMenu("p1").map((i) => ("label" in i ? i.label : ""))
        for (const want of ["Environment variables…", "Saved commands…", "Appearance…", "MCP servers…", "Remove project"]) {
            expect(labels).toContain(want)
        }
    })

    it("is empty for a project that no longer exists", () => {
        useStore.setState({ projects: [] })
        expect(projectContextMenu("gone")).toEqual([])
    })
})
