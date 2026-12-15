import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, MAIN_VIEWS } from "../src/renderer/src/store"
import { useSettings, type AgentPreset } from "../src/renderer/src/settings"
import { useConfirm } from "../src/renderer/src/confirm"
import { track, trackIfAllowed } from "../src/renderer/src/track"
import { USAGE_EVENTS, isUsageEvent } from "../src/shared/usageEvents"

const sent: { name: string; n?: number }[] = []

/** Only what the instrumented paths touch, plus a recording `usageLog`. */
function stubApi(withUsageLog = true): void {
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            ...(withUsageLog
                ? { usageLog: { track: (name: string, n?: number) => sent.push({ name, n }) } }
                : {}),
            projects: { setActive: async (): Promise<void> => undefined },
            git: { changes: async (): Promise<{ path: string }[]> => [] },
            pty: {
                buffer: async (): Promise<{ buffer: string; exitCode: number | undefined }> => ({
                    buffer: "",
                    exitCode: undefined
                }),
                input: (): void => undefined,
                kill: (): void => undefined
            },
            workspace: { save: (): void => undefined },
            settings: { save: (): void => undefined },
            ledger: { append: (): void => undefined }
        }
    }
}

const names = (): string[] => sent.map((s) => s.name)

beforeEach(() => {
    sent.length = 0
    stubApi()
})

describe("track", () => {
    it("does not throw when window.api.usageLog is undefined", () => {
        stubApi(false)
        expect(() => track("board.dispatch" as never)).not.toThrow()
    })

    it("does not throw when there is no window at all", () => {
        delete (globalThis as unknown as { window?: unknown }).window
        expect(() => track("board.dispatch" as never)).not.toThrow()
    })

    it("does not throw when the channel throws", () => {
        ;(globalThis as unknown as { window: unknown }).window = {
            api: {
                usageLog: {
                    track: () => {
                        throw new Error("closed")
                    }
                }
            }
        }
        expect(() => track("board.dispatch" as never)).not.toThrow()
    })

    it("trackIfAllowed skips a name that is not on the allow-list", () => {
        trackIfAllowed("palette.run:new:some-user-agent")
        trackIfAllowed("palette.run:act:zoom")
        expect(names()).toEqual(["palette.run:act:zoom"])
    })
})

describe("instrumented store actions", () => {
    it("setView sends view.open:<id>", () => {
        useStore.getState().setView("tasks")
        expect(names()).toContain("view.open:tasks")
    })

    it("setUsageOpen(true) sends modal.open:usage and false sends nothing", () => {
        useStore.getState().setUsageOpen(true)
        expect(names()).toEqual(["modal.open:usage"])
        useStore.getState().setUsageOpen(false)
        expect(names()).toEqual(["modal.open:usage"])
    })

    it("newTab sends pane.open:shell or pane.open:agent", () => {
        useStore.setState({
            activeId: "p1",
            projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: Date.now() }]
        })
        useStore.getState().newTab("shell")
        expect(names()).toContain("pane.open:shell")
    })
})

function agentPreset(): AgentPreset {
    return {
        id: "claude-ai",
        name: "Claude",
        runMode: "agent",
        command: "claude",
        resumeArgs: "",
        badge: "",
        apiKeyEnv: "",
        model: "",
        modelEnv: "",
        icon: "",
        category: ""
    }
}

describe("dispatchBoardTask", () => {
    beforeEach(() => {
        useConfirm.setState({ current: null })
        useSettings.setState({
            agents: [agentPreset()],
            routingRules: [],
            defaultAgentId: "claude-ai",
            usageLog: []
        })
        useStore.setState({
            activeId: "p1",
            projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: Date.now() }],
            tabsByProject: {},
            termAgents: {},
            termCwd: {},
            boardTasks: [
                { id: "t1", projectId: "p1", title: "Fix it", column: "todo", createdAt: Date.now() }
            ],
            activity: []
        })
    })

    it("sends board.dispatch once the session has actually started", async () => {
        const p = useStore.getState().dispatchBoardTask("t1", { worktree: false })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        expect(names()).not.toContain("board.dispatch")
        useConfirm.getState().answer(true)
        await p
        expect(names()).toContain("board.dispatch")
    })

    it("sends nothing when the confirm is declined", async () => {
        const p = useStore.getState().dispatchBoardTask("t1", { worktree: false })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(false)
        await p
        expect(names()).not.toContain("board.dispatch")
    })
})

// The allow-list in src/shared cannot import renderer types, so drift between it
// and the store is caught here: a new view or modal that is not listed would be
// silently dropped by main, and its use would never be counted.
describe("allow-list covers the store", () => {
    it("has view.open:<id> for every MainView", () => {
        for (const v of MAIN_VIEWS) expect(USAGE_EVENTS, `view ${v}`).toContain(`view.open:${v}`)
    })

    it("has modal.open:<id> for every *Open boolean in the store", () => {
        const initial = useStore.getInitialState() as unknown as Record<string, unknown>
        const flags = Object.keys(initial).filter(
            (k) => /^[a-z]+Open$/.test(k) && typeof initial[k] === "boolean"
        )
        expect(flags.length).toBeGreaterThan(5)
        for (const k of flags) {
            const id = k.slice(0, -"Open".length)
            expect(isUsageEvent(`modal.open:${id}`), `modal ${id}`).toBe(true)
        }
    })
})
