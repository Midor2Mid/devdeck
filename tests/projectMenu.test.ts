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
        for (const want of ["Environment variables…", "Saved commands…", "Icon & colour…", "MCP servers…", "Remove project"]) {
            expect(labels).toContain(want)
        }
    })

    it("says what the first item does, and only offers it when it would do something", () => {
        useStore.setState({
            projects: [
                { id: "p1", name: "app", path: "D:/app", addedAt: 1 },
                { id: "p2", name: "api", path: "D:/api", addedAt: 2 }
            ],
            activeId: "p1",
            tabsByProject: {}
        })
        const labelsOf = (id: string): string[] =>
            projectContextMenu(id).map((i) => ("label" in i ? (i.label ?? "") : ""))
        expect(labelsOf("p2")[0]).toBe("Switch to this project")
        expect(labelsOf("p1")).not.toContain("Switch to this project")
        expect(labelsOf("p1")).not.toContain("Open")
    })

    it("is empty for a project that no longer exists", () => {
        useStore.setState({ projects: [] })
        expect(projectContextMenu("gone")).toEqual([])
    })
})
