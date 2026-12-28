import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { useSettings } from "../src/renderer/src/settings"
import { collectLeaves } from "../src/renderer/src/layout"
import { forgetSignals } from "../src/renderer/src/agentSignals"
import { stubApi } from "./helpers/stubApi"
import type { Project } from "../src/preload/index"

/**
 * Split with an agent (item 16a). A split used to be a shell only, so a second
 * agent beside the first skipped the preset's launch command and never became a
 * tracked session. splitActive with a preset id must produce the same session
 * newTab does.
 */

const P = (id: string): Project => ({ id, name: id, path: "D:/" + id, addedAt: 0 })

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    stubApi({
        projects: { setActive: async () => undefined },
        workspace: { save: () => undefined },
        settings: { save: () => undefined },
        pty: { kill: () => undefined }
    })
    useStore.setState({
        projects: [P("a")],
        activeId: "a",
        termLayout: "tabs",
        tabsByProject: {},
        activeTabByProject: {},
        activePaneByProject: {},
        activity: []
    })
})

describe("splitActive with an agent preset", () => {
    it("starts a tracked agent session beside the active pane", () => {
        const claude = useSettings.getState().agents.find((a) => a.runMode !== "normal")!
        const first = useStore.getState().newTab(SHELL) as string
        useStore.getState().splitActive("row", claude.id)
        const s = useStore.getState()
        const panes = (s.tabsByProject.a ?? []).flatMap((t) => collectLeaves(t.root))
        expect(panes).toHaveLength(2)
        const split = panes.find((id) => id !== first) as string
        expect(s.termAgents[split]).toBe(claude.id)
        // Its own launch command, the status a launch gets, and a start record.
        expect(s.termInit[split]).toBe(claude.command)
        expect(s.agentStatus[split]).toBeDefined()
        expect(s.activePaneByProject.a).toBe(split)
        expect(s.activity.some((x) => x.termId === split && x.kind === "start")).toBe(true)
        forgetSignals(split)
    })

    it("names the split agent pane so it never shares the tab's label", () => {
        const claude = useSettings.getState().agents.find((a) => a.runMode !== "normal")!
        const first = useStore.getState().newTab(SHELL) as string
        useStore.getState().splitActive("row", claude.id)
        const s = useStore.getState()
        const tab = (s.tabsByProject.a ?? [])[0]
        const split = collectLeaves(tab.root).find((id) => id !== first) as string
        // Derived, not stamped: the pane header and every list read one name.
        expect(s.termNames[split]).toBeUndefined()
        expect(s.paneLabel(split)).toBe(`${tab.name} · ${claude.name} 2`)
        expect(s.paneLabel(first)).not.toBe(s.paneLabel(split))
        forgetSignals(split)
    })

    it("gives a split shell the same name in the session list as on its pane header", () => {
        const first = useStore.getState().newTab(SHELL) as string
        useStore.getState().splitActive("col", SHELL)
        const s = useStore.getState()
        const tab = (s.tabsByProject.a ?? [])[0]
        const split = collectLeaves(tab.root).find((id) => id !== first) as string
        const names = Object.fromEntries(s.sessions().map((x) => [x.termId, x.sessionName]))
        expect(names[first]).toBe(`${tab.name} · pane 1`)
        expect(names[split]).toBe(`${tab.name} · pane 2`)
        // A rename wins everywhere.
        useStore.setState({ termNames: { [split]: "dev server" } })
        expect(useStore.getState().paneLabel(split)).toBe("dev server")
        expect(useStore.getState().paneLabel("gone")).toBe("session")
    })

    it("leaves a shell split as a plain shell with no launch command", () => {
        const first = useStore.getState().newTab(SHELL) as string
        useStore.getState().splitActive("col", SHELL)
        const s = useStore.getState()
        const split = (s.tabsByProject.a ?? []).flatMap((t) => collectLeaves(t.root)).find((id) => id !== first) as string
        expect(s.termInit[split]).toBeUndefined()
        expect(s.agentStatus[split]).toBeUndefined()
    })
})
