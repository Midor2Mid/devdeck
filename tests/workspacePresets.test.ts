import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { useSettings } from "../src/renderer/src/settings"
import { collectLeaves } from "../src/renderer/src/layout"
import { stubApi } from "./helpers/stubApi"
import type { Project } from "../src/preload/index"

/**
 * Saved layouts (B8): a save is named and its name never collides, and Open
 * REPLACES the project's tabs instead of appending to them.
 */

const P = (id: string): Project => ({ id, name: id, path: "D:/" + id, addedAt: 0 })
let killed: string[] = []

beforeEach(() => {
    killed = []
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    stubApi({
        projects: { setActive: async () => undefined },
        workspace: { save: () => undefined },
        settings: { save: () => undefined },
        pty: { kill: (id) => void killed.push(id) }
    })
    useSettings.setState({ workspacePresets: [] })
    useStore.setState({
        projects: [P("a")],
        activeId: "a",
        tabsByProject: {},
        activeTabByProject: {},
        activePaneByProject: {},
        closedSessions: []
    })
})

const panesOf = (pid: string): string[] =>
    (useStore.getState().tabsByProject[pid] ?? []).flatMap((t) => collectLeaves(t.root))

describe("saveWorkspacePreset", () => {
    it("stores the name given, or the next free Layout N when blank", () => {
        useStore.getState().newTab(SHELL)
        expect(useStore.getState().saveWorkspacePreset("a", "  Review  ")).toBe("Review")
        expect(useStore.getState().saveWorkspacePreset("a", "")).toBe("Layout 1")
        expect(useStore.getState().saveWorkspacePreset("a")).toBe("Layout 2")
        expect(useSettings.getState().workspacePresets.map((p) => p.name)).toEqual(["Review", "Layout 1", "Layout 2"])
    })

    it("saves nothing for a project with no tabs", () => {
        expect(useStore.getState().saveWorkspacePreset("a", "x")).toBeUndefined()
        expect(useSettings.getState().workspacePresets).toEqual([])
    })
})

describe("openWorkspacePreset", () => {
    it("replaces the project's open tabs, closing each through the ordinary closer", () => {
        useStore.getState().newTab(SHELL)
        useStore.getState().saveWorkspacePreset("a", "one shell")
        const before = useStore.getState().newTab(SHELL) as string
        expect(panesOf("a")).toHaveLength(2)

        const id = useSettings.getState().workspacePresets[0].id
        useStore.getState().openWorkspacePreset(id, { replace: true })

        const after = panesOf("a")
        expect(after).toHaveLength(1)
        expect(after).not.toContain(before)
        expect(killed).toContain(before)
        // Recorded for Reopen like any close.
        expect(useStore.getState().closedSessions.some((c) => c.termId === before)).toBe(true)
    })

    it("still appends without replace (the old path, kept for callers that ask)", () => {
        useStore.getState().newTab(SHELL)
        useStore.getState().saveWorkspacePreset("a", "one shell")
        const id = useSettings.getState().workspacePresets[0].id
        useStore.getState().openWorkspacePreset(id)
        expect(panesOf("a")).toHaveLength(2)
    })
})
