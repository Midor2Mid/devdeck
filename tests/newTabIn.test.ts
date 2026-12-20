import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { stubApi } from "./helpers/stubApi"
import type { Project } from "../src/preload/index"

/**
 * `newTabIn` launches into a project that may not be the one on screen.
 *
 * It used to `set({ activeId })` directly: the desktop strip's "+" moved you
 * without recording MRU (so Ctrl+Shift+K went back to the wrong place), and a
 * phone tap moved the desktop under whoever was sitting at it.
 */

const P = (id: string): Project => ({ id, name: id, path: "D:/" + id, addedAt: 0 })

let created: { id: string; cwd?: string; projectId?: string }[] = []

beforeEach(() => {
    created = []
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    stubApi({
        projects: { setActive: async () => undefined },
        workspace: { save: () => undefined },
        settings: { save: () => undefined },
        pty: { create: (o) => void created.push(o) }
    })
    useStore.setState({
        projects: [P("a"), P("b")],
        activeId: "a",
        projectMru: ["a", "b"],
        projectCycle: null,
        view: "mission",
        tabsByProject: {},
        activeTabByProject: {},
        activePaneByProject: {}
    })
})

describe("newTabIn from the desktop", () => {
    it("records the visit, so Ctrl+Shift+K returns to where you were", () => {
        const id = useStore.getState().newTabIn("b", SHELL)
        const s = useStore.getState()
        expect(s.activeId).toBe("b")
        expect(s.projectMru[0]).toBe("b")
        expect(s.projectMru[1]).toBe("a")
        expect(s.tabsByProject.b?.length).toBe(1)
        expect(s.activePaneByProject.b).toBe(id)
        // The desktop pane mounts and spawns itself.
        expect(created).toEqual([])
    })
})

describe("newTabIn from the phone", () => {
    it("does not move the desktop", () => {
        useStore.getState().newTabIn("b", SHELL, undefined, { remote: true })
        const s = useStore.getState()
        expect(s.activeId).toBe("a")
        expect(s.view).toBe("mission")
        expect(s.projectMru).toEqual(["a", "b"])
        expect(s.activeTabByProject.b).toBeUndefined()
    })

    it("adds the tab to the target project, not the active one", () => {
        const id = useStore.getState().newTabIn("b", SHELL, undefined, { remote: true })
        const s = useStore.getState()
        expect(s.tabsByProject.a ?? []).toHaveLength(0)
        expect(s.tabsByProject.b?.[0]?.root).toEqual({ kind: "leaf", termId: id })
    })

    it("spawns the pty itself, because an off-screen pane never mounts", () => {
        const id = useStore.getState().newTabIn("b", SHELL, undefined, { remote: true })
        expect(created).toHaveLength(1)
        expect(created[0].id).toBe(id)
        expect(created[0].projectId).toBe("b")
        expect(created[0].cwd).toBe("D:/b")
    })

    it("does nothing for an unknown project", () => {
        expect(useStore.getState().newTabIn("zz", SHELL, undefined, { remote: true })).toBeUndefined()
        expect(created).toEqual([])
    })
})
