import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { stubApi } from "./helpers/stubApi"
import { useSettings } from "../src/renderer/src/settings"
import { forgetSignals } from "../src/renderer/src/agentSignals"
import type { Project } from "../src/preload/index"

/**
 * `newTabIn` launches into a project that may not be the one on screen.
 *
 * It used to `set({ activeId })` directly: the desktop strip's "+" moved you
 * without recording MRU (so Ctrl+Shift+K went back to the wrong place), and a
 * phone tap moved the desktop under whoever was sitting at it.
 */

const P = (id: string): Project => ({ id, name: id, path: "D:/" + id, addedAt: 0 })

let created: { id: string }[] = []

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

describe("a background launch into another project (the phone's path, phoneLaunch.ts)", () => {
    const bg = (agentId: string): string | undefined =>
        useStore.getState().newTab(agentId, undefined, undefined, undefined, undefined, {
            background: true,
            projectId: "b"
        })

    it("does not move the desktop", () => {
        bg(SHELL)
        const s = useStore.getState()
        expect(s.activeId).toBe("a")
        expect(s.view).toBe("mission")
        expect(s.projectMru).toEqual(["a", "b"])
        expect(s.activeTabByProject.b).toBeUndefined()
    })

    it("adds the tab to the target project, not the active one", () => {
        const id = bg(SHELL)
        const s = useStore.getState()
        expect(s.tabsByProject.a ?? []).toHaveLength(0)
        expect(s.tabsByProject.b?.[0]?.root).toEqual({ kind: "leaf", termId: id })
    })

    it("does not retarget 'the last agent' for an AGENT launched in the background", () => {
        // Review M1: Send to AI, the editor's send-to-agent and the composer's
        // default target follow lastAgentTermId. A phone-started agent in a
        // project you are not looking at must not capture them.
        const claude = useSettings.getState().agents.find((x) => x.runMode !== "normal")!
        useStore.setState({ lastAgentTermId: "desk-agent" })
        const id = bg(claude.id) as string
        expect(id).toBeTruthy()
        expect(useStore.getState().termAgents[id]).toBe(claude.id)
        expect(useStore.getState().lastAgentTermId).toBe("desk-agent")
        forgetSignals(id)
    })
})
