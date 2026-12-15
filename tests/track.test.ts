import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore, MAIN_VIEWS } from "../src/renderer/src/store"
import { useSettings, type AgentPreset } from "../src/renderer/src/settings"
import { useConfirm } from "../src/renderer/src/confirm"
import { track, trackIfAllowed } from "../src/renderer/src/track"
import { readFileSync } from "node:fs"
import { USAGE_EVENTS, PALETTE_IDS, isUsageEvent } from "../src/shared/usageEvents"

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

describe("view.open on every real change of the main view", () => {
    const viewOpens = (): string[] => names().filter((n) => n.startsWith("view.open:"))
    const P1 = { id: "p1", name: "P1", path: "/repo", addedAt: 1 }
    const P2 = { id: "p2", name: "P2", path: "/other", addedAt: 2 }

    beforeEach(() => {
        useStore.setState({
            view: "mission",
            termLayout: "tabs",
            activeId: "p1",
            projects: [P1, P2],
            tabsByProject: {},
            viewByProject: {},
            activeTabByProject: {},
            activePaneByProject: {}
        })
        sent.length = 0
    })

    it("newTab from another view counts Terminal once", () => {
        useStore.getState().newTab("shell")
        expect(viewOpens()).toEqual(["view.open:terminal"])
    })

    it("jumpToTerm into another project counts Terminal once", () => {
        useStore.setState({ tabsByProject: { p2: [{ id: "tab9", name: "x", root: { kind: "leaf", termId: "t9" } }] } })
        sent.length = 0
        useStore.getState().jumpToTerm("t9")
        expect(viewOpens()).toEqual(["view.open:terminal"])
    })

    it("switching project counts the view it lands on, when that view changes", async () => {
        useStore.setState({ viewByProject: { p1: "mission", p2: "terminal" } })
        sent.length = 0
        await useStore.getState().setActiveProject("p2")
        expect(viewOpens()).toEqual(["view.open:terminal"])
    })

    it("pressing the view already shown does not count it again", () => {
        useStore.getState().setView("terminal")
        useStore.getState().setView("terminal")
        useStore.getState().setView("tasks")
        expect(viewOpens()).toEqual(["view.open:terminal", "view.open:tasks"])
    })

    it("launch counts the start view, even when it is the default view", async () => {
        // Every namespace load() touches but this test does not care about is a
        // no-op: a proxy answers any property path with a callable that does nothing.
        const noop: unknown = new Proxy(function () {}, { get: () => noop, apply: () => undefined })
        const orNoop = <T extends object>(o: T): T =>
            new Proxy(o, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : noop) })
        const api = (globalThis as unknown as { window: { api: Record<string, object> } }).window.api
        const real: Record<string, object> = {
            ...api,
            projects: { ...api.projects, list: async () => ({ projects: [P1], activeId: "p1" }) },
            workspace: { ...api.workspace, load: async () => ({ ok: true, data: { view: "mission" } }) }
        }
        const wrapped: Record<string, object> = {}
        for (const [k, v] of Object.entries(real)) wrapped[k] = orNoop(v)
        ;(globalThis as unknown as { window: unknown }).window = { api: orNoop(wrapped) }
        await useStore.getState().init()
        expect(viewOpens()).toEqual(["view.open:mission"])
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

    it("view.open is tracked in exactly one place in the store (the view-change subscriber)", () => {
        // Paths into a view set `view` directly all over the store; tracking
        // at each of them is how six of them were missed. One choke point.
        const src = readFileSync("src/renderer/src/store.ts", "utf8")
        expect(src.match(/view\.open:/g) ?? []).toHaveLength(1)
    })

    it("has modal.open:<id> for every *Open boolean in the store", () => {
        const initial = useStore.getInitialState() as unknown as Record<string, unknown>
        const flags = Object.keys(initial).filter(
            (k) => /Open$/.test(k) && typeof initial[k] === "boolean"
        )
        expect(flags.length).toBeGreaterThan(5)
        for (const k of flags) {
            // camelCase flags keep their case: remoteSettingsOpen -> "remoteSettings".
            const id = k.slice(0, -4)
            expect(isUsageEvent(`modal.open:${id}`), `modal ${id}`).toBe(true)
        }
    })
})

// The palette builds its commands inside a component's useMemo, so they cannot
// be imported; the literal `id: "x:y"` entries are read from the source instead.
// A renamed or added static command that is not in PALETTE_IDS would otherwise
// silently stop being counted.
describe("palette ids", () => {
    const src = readFileSync("src/renderer/src/components/CommandPalette.tsx", "utf8")
    const literal = [...src.matchAll(/\bid: "([a-z-]+:[a-z-]+)"/g)].map((m) => m[1])

    it("finds the static command ids", () => {
        expect(literal.length).toBeGreaterThan(15)
    })

    it("every static id is in PALETTE_IDS (view:* is covered by view.open)", () => {
        const ids: readonly string[] = PALETTE_IDS
        for (const id of literal.filter((i) => !i.startsWith("view:")))
            expect(ids, `palette id ${id}`).toContain(id)
    })

    it("every PALETTE_IDS entry still exists in the palette", () => {
        // layout:tabs / layout:grid are built from a literal array ("layout:" + l).
        for (const id of PALETTE_IDS.filter((i) => i !== "layout:tabs" && i !== "layout:grid"))
            expect(literal, `palette id ${id}`).toContain(id)
    })
})
