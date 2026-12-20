import { describe, it, expect, beforeAll, beforeEach } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { useSettings, type AgentPreset } from "../src/renderer/src/settings"
import { leaf } from "../src/renderer/src/layout"
import { launchFromPhone } from "../src/renderer/src/phoneLaunch"
import { stubApi } from "./helpers/stubApi"

// The phone's "+ Agent" / "+ Shell" (B2 and the F2 "a phone tap moves the
// desktop" finding). Driven through the real store with a recording pty stub:
// that the desktop did NOT move, and that a process WAS asked for, are both
// claims only a recording can show.

const created: { id: string; initialCommand?: string; cwd?: string; projectId?: string; agentId?: string }[] = []
const activated: string[] = []

beforeAll(async () => {
    stubApi({
        pty: {
            onData: () => () => undefined,
            onExit: () => () => undefined,
            kill: () => undefined,
            input: () => undefined,
            create: (o) => {
                created.push(o)
            }
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async () => ({ supported: true, error: null }),
            onActivate: () => () => undefined
        },
        attention: { onDeclared: () => () => undefined },
        triggers: { onFired: () => () => undefined },
        projects: {
            list: async () => ({ projects: [], activeId: null }),
            setActive: async (id) => {
                activated.push(id)
            }
        },
        workspace: {
            load: async () => ({ ok: true as const, data: { termAgents: {} } }),
            save: () => undefined
        },
        settings: { save: () => undefined },
        ledger: { append: () => undefined, read: async () => [] },
        git: { changes: async () => [] }
    })
    await useStore.getState().init()
})

/** The new session's id; fails the test if the launch was refused. */
function launched(projectId: string, shell: boolean): string {
    const r = launchFromPhone(projectId, shell)
    if (!r.ok) throw new Error("launch refused: " + r.reason)
    return r.termId
}

/** A preset built from a real default, so a field added to AgentPreset does not break this file. */
function preset(over: Partial<AgentPreset>): AgentPreset {
    return { ...useSettings.getState().agents[0], ...over }
}

beforeEach(() => {
    created.length = 0
    activated.length = 0
    useStore.setState({
        view: "terminal",
        activeId: "desk",
        projects: [
            { id: "desk", name: "Desk", path: "C:/desk", addedAt: 1 },
            { id: "phone", name: "Phone", path: "C:/phone", addedAt: 2 }
        ],
        termAgents: { tDesk: "claude" },
        termInit: {},
        termCwd: {},
        termShells: {},
        agentStatus: {},
        paneHold: {},
        tabsByProject: { desk: [{ id: "tabDesk", name: "claude 1", root: leaf("tDesk") }] },
        activeTabByProject: { desk: "tabDesk" },
        activePaneByProject: { desk: "tDesk" }
    })
    useSettings.setState({
        agents: [
            // A normal-mode command first: the case where agents[0] started a dev
            // server and called it an agent.
            preset({ id: "devsrv", name: "Dev server", command: "npm run dev", runMode: "normal" }),
            preset({ id: "claude", name: "Claude", command: "claude", runMode: "agent" })
        ]
    })
})

describe("the phone's + Agent starts the desktop's primary agent (B2)", () => {
    it("skips a normal-mode preset that sits first, like the desktop button does", () => {
        const id = launched("phone", false)
        expect(useStore.getState().termAgents[id]).toBe("claude")
        expect(created).toHaveLength(1)
        expect(created[0]).toMatchObject({ id, initialCommand: "claude", cwd: "C:/phone", projectId: "phone", agentId: "claude" })
    })

    it("starts nothing when no agent is configured, rather than guessing one", () => {
        useSettings.setState({ agents: [] })
        // A refusal the phone is told about (S1), not a silent nothing.
        expect(launchFromPhone("phone", false)).toEqual({ ok: false, reason: "no-agent" })
        expect(useStore.getState().tabsByProject.phone).toBeUndefined()
        expect(created).toEqual([])
    })

    it("+ Shell starts a plain shell with no agent preset", () => {
        const id = launched("phone", true)
        expect(useStore.getState().termAgents[id]).toBe(SHELL)
        expect(created[0].agentId).toBeUndefined()
        expect(created[0].initialCommand).toBeUndefined()
    })

    it("ignores a project the desktop does not have", () => {
        expect(launchFromPhone("nope", false)).toEqual({ ok: false, reason: "unknown-project" })
        expect(created).toEqual([])
    })
})

describe("a phone launch does not move the desktop", () => {
    it("adds the tab to its project and switches nothing", () => {
        const id = launched("phone", false)
        const s = useStore.getState()
        expect(s.activeId).toBe("desk")
        expect(activated).toEqual([])
        expect(s.view).toBe("terminal")
        expect(s.activeTabByProject.desk).toBe("tabDesk")
        expect(s.activePaneByProject.desk).toBe("tDesk")
        // The new tab is in the phone's project, not the active one.
        expect(s.tabsByProject.desk).toHaveLength(1)
        expect(s.tabsByProject.phone?.some((t) => t.root.kind === "leaf" && t.root.termId === id)).toBe(true)
        expect(s.projectIdOfTerm(id)).toBe("phone")
    })

    it("does not even switch the tab when the desktop is already on that project", () => {
        useStore.setState({ activeId: "phone" })
        launchFromPhone("phone", false)
        const s = useStore.getState()
        expect(s.activeId).toBe("phone")
        expect(s.activeTabByProject.phone).toBeUndefined()
        expect(activated).toEqual([])
    })

    it("spawns the process itself, because a background pane never mounts to do it", () => {
        // Without this, the phone's attach finds no process and asks the
        // desktop to open the pane - the jump this path exists to remove.
        const id = launched("phone", false)
        expect(created.map((c) => c.id)).toEqual([id])
    })
})
