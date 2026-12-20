import { describe, it, expect, beforeAll, beforeEach } from "vitest"
import { useStore } from "../src/renderer/src/store"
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

// Review finding (round-6-c): a phone launch must not re-point the desktop's
// "send to agent" target. `newTab` sets lastAgentTermId for every agent tab,
// background or not, so after a phone "+ Agent" in project B the editor's
// "Send to agent" and the browser's "Send to AI" (both read lastAgentTermId)
// type project A's selection into project B's agent - silently.
describe("a phone launch leaves the desktop's send target alone", () => {
    it("does not move lastAgentTermId to the phone's session", () => {
        useStore.setState({ lastAgentTermId: "tDesk" })
        const id = launchFromPhone("phone", false)
        expect(id).toBeDefined()
        expect(useStore.getState().lastAgentTermId).toBe("tDesk")
    })
})
