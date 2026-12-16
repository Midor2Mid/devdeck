import { describe, it, expect, beforeAll, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { leaf } from "../src/renderer/src/layout"
import {
    restoreBrowserState,
    validDevCommand,
    setCurrentUrl,
    withoutDevServerInit,
    MAX_RECENTS
} from "../src/renderer/src/browserState"
import { SEARCH_URL } from "../src/shared/browserInput"

let ptyExit: (e: { id: string; exitCode: number; stale?: boolean }) => void = () => undefined
let ptyData: (e: { id: string; data: string }) => void = () => undefined
let saved: unknown = null
/** Held open by a test to write state while projects.remove is in flight. */
let removeGate: Promise<void> = Promise.resolve()
/** Every pty.create the store asked for, in order. */
const created: { id: string; initialCommand?: string; cwd?: string; shell?: unknown; projectId?: string }[] = []

/** Only the namespaces this path touches, as in tests/paneHold.test.ts. */
function stubApi(): void {
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            pty: {
                onData: (fn: (e: { id: string; data: string }) => void): (() => void) => {
                    ptyData = fn
                    return (): void => undefined
                },
                onExit: (
                    fn: (e: { id: string; exitCode: number; stale?: boolean }) => void
                ): (() => void) => {
                    ptyExit = fn
                    return (): void => undefined
                },
                kill: (): void => undefined,
                input: (): void => undefined,
                create: (o: (typeof created)[number]): void => {
                    created.push(o)
                }
            },
            notify: {
                state: async (): Promise<{ supported: boolean; error: string | null }> => ({
                    supported: true,
                    error: null
                }),
                attention: async (): Promise<{ supported: boolean; error: string | null }> => ({
                    supported: true,
                    error: null
                }),
                onActivate: (): (() => void) => (): void => undefined
            },
            attention: { onDeclared: (): (() => void) => (): void => undefined },
            triggers: { onFired: (): (() => void) => (): void => undefined },
            projects: {
                list: async (): Promise<{ projects: unknown[]; activeId: string | null }> => ({
                    projects: [],
                    activeId: null
                }),
                remove: async (): Promise<{ projects: unknown[]; activeId: string | null }> => {
                    await removeGate
                    return { projects: [], activeId: null }
                }
            },
            workspace: {
                // An older workspace.json: everything but browserState, which must
                // then read as `{}` rather than undefined.
                load: async () => ({ ok: true as const, data: { termAgents: {} } }),
                save: (w: unknown): void => {
                    saved = w
                }
            },
            settings: { save: (): void => undefined },
            ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] },
            git: { changes: async (): Promise<{ path: string }[]> => [] }
        }
    }
}

function seed(): void {
    useStore.setState({
        view: "browser",
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: Date.now() }],
        termAgents: { tOld: "claude" },
        termInit: {},
        termCwd: {},
        agentStatus: {},
        paneHold: {},
        tabsByProject: { p1: [{ id: "tab1", name: "claude 1", root: leaf("tOld") }] },
        activeTabByProject: { p1: "tab1" },
        activePaneByProject: { p1: "tOld" },
        browserState: {},
        devServerTerm: {}
    })
}

describe("browserState restore", () => {
    it("restore tolerates missing and corrupt browserState", () => {
        expect(restoreBrowserState(undefined)).toEqual({})
        expect(restoreBrowserState(null)).toEqual({})
        expect(restoreBrowserState("x")).toEqual({})
        expect(restoreBrowserState([1, 2])).toEqual({})
        const long = "http://localhost:3000/" + "a".repeat(2048)
        const many = Array.from({ length: 80 }, (_, i) => `http://localhost:${3000 + i}/`)
        const out = restoreBrowserState(
            JSON.parse(
                JSON.stringify({
                    p1: {
                        url: "javascript:alert(1)",
                        recents: ["file:///c:/x", 7, long, "https://a.dev/", "https://a.dev/", ...many],
                        devCommand: "npm run dev\nrm -rf /"
                    },
                    p2: { url: "http://localhost:5173/", recents: "nope", devCommand: "pnpm run dev" },
                    p3: 5,
                    p4: [],
                    __proto__: { polluted: true }
                })
            )
        )
        expect(out.p1.url).toBeUndefined()
        expect(out.p1.devCommand).toBeUndefined()
        expect(out.p1.recents[0]).toBe("https://a.dev/")
        expect(out.p1.recents).toHaveLength(MAX_RECENTS)
        expect(new Set(out.p1.recents).size).toBe(MAX_RECENTS)
        expect(out.p2).toEqual({ url: "http://localhost:5173/", recents: [], devCommand: "pnpm run dev" })
        expect(out.p3).toBeUndefined()
        expect(out.p4).toBeUndefined()
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
        expect(Object.keys(out).sort()).toEqual(["p1", "p2"])
    })

    it("setDevCommand rejects control chars and > 500 chars", () => {
        expect(validDevCommand("npm run dev")).toBe("npm run dev")
        expect(validDevCommand("npm run dev\r")).toBeNull()
        expect(validDevCommand("npm\u001b[2Jrun")).toBeNull()
        expect(validDevCommand("a".repeat(501))).toBeNull()
        expect(validDevCommand("a".repeat(500))).toBe("a".repeat(500))
    })
})

describe("browser state in the store", () => {
    beforeAll(async () => {
        stubApi()
        await useStore.getState().init()
    })

    it("an older workspace without the key reads as {}", () => {
        expect(useStore.getState().browserState).toEqual({})
    })

    it("recents dedupe, cap 50, skip search urls", () => {
        seed()
        const st = useStore.getState()
        for (let i = 0; i < 60; i++) st.setBrowserUrl("p1", `http://localhost:${3000 + i}/`)
        st.setBrowserUrl("p1", "http://localhost:3010/")
        let entry = useStore.getState().browserState.p1
        expect(entry.url).toBe("http://localhost:3010/")
        expect(entry.recents).toHaveLength(50)
        expect(entry.recents[0]).toBe("http://localhost:3010/")
        expect(entry.recents.filter((u) => u === "http://localhost:3010/")).toHaveLength(1)

        st.setBrowserUrl("p1", SEARCH_URL + "react%20hooks")
        entry = useStore.getState().browserState.p1
        expect(entry.url).toBe(SEARCH_URL + "react%20hooks")
        expect(entry.recents[0]).toBe("http://localhost:3010/")

        // A non-web URL is never stored, so memory and disk agree.
        st.setBrowserUrl("p1", "file:///c:/secret")
        expect(useStore.getState().browserState.p1.url).toBe(SEARCH_URL + "react%20hooks")
    })

    it("setDevCommand rejects control chars and > 500 chars", () => {
        seed()
        const st = useStore.getState()
        st.setDevCommand("p1", "npm run dev")
        expect(useStore.getState().browserState.p1.devCommand).toBe("npm run dev")
        st.setDevCommand("p1", "npm run dev\nshutdown /s")
        st.setDevCommand("p1", "x".repeat(501))
        expect(useStore.getState().browserState.p1.devCommand).toBe("npm run dev")
    })

    it("persists browserState with the workspace", async () => {
        seed()
        vi.useFakeTimers()
        try {
            useStore.getState().setBrowserUrl("p1", "http://localhost:4321/")
            vi.advanceTimersByTime(1000)
        } finally {
            vi.useRealTimers()
        }
        const w = saved as { browserState?: Record<string, { url?: string }>; boardPrefs?: unknown }
        expect(w.browserState?.p1.url).toBe("http://localhost:4321/")
        expect(w.boardPrefs).toBeDefined()
    })

    it("background newTab leaves view and active tab unchanged", () => {
        seed()
        const id = useStore.getState().newTab(SHELL, "npm run dev", "dev server", "/repo", undefined, {
            background: true
        })
        const s = useStore.getState()
        expect(id).toBeDefined()
        expect(s.view).toBe("browser")
        expect(s.activeTabByProject.p1).toBe("tab1")
        expect(s.activePaneByProject.p1).toBe("tOld")
        expect(s.tabsByProject.p1).toHaveLength(2)
        expect(s.termInit[id!]).toBe("npm run dev")
    })

    it("second start while one is starting or alive reuses it", () => {
        seed()
        const st = useStore.getState()
        const first = st.startDevServer("p1", "npm run dev")
        expect(first).not.toBeNull()
        expect(useStore.getState().devServerTerm.p1).toBe(first)
        expect(useStore.getState().devServerAlive("p1")).toBe(first)
        expect(useStore.getState().startDevServer("p1", "npm run dev")).toBe(first)
        expect(useStore.getState().tabsByProject.p1).toHaveLength(2)
        expect(useStore.getState().view).toBe("browser")

        // Once its process exits it is no longer alive, and a start spawns anew.
        ptyExit({ id: first!, exitCode: 1 })
        expect(useStore.getState().devServerAlive("p1")).toBeNull()
        const second = useStore.getState().startDevServer("p1", "npm run dev")
        expect(second).not.toBe(first)
        expect(useStore.getState().tabsByProject.p1).toHaveLength(3)
    })

    it("adopts a live pane already running the command", () => {
        seed()
        useStore.setState((s) => ({
            termAgents: { ...s.termAgents, tDev: SHELL },
            termInit: { tDev: "npm run dev" },
            tabsByProject: {
                p1: [...s.tabsByProject.p1, { id: "tab2", name: "shell 2", root: leaf("tDev") }]
            }
        }))
        // As TerminalPane does on mount, before it asks main for the process.
        useStore.getState().noteSpawnAttempt("tDev")
        expect(useStore.getState().devServerAlive("p1", "npm run dev")).toBe("tDev")
        expect(useStore.getState().startDevServer("p1", "npm run dev")).toBe("tDev")
        expect(useStore.getState().devServerTerm.p1).toBe("tDev")
        expect(useStore.getState().tabsByProject.p1).toHaveLength(2)
    })

    it("refuses an invalid command or a project that is not active", () => {
        seed()
        expect(useStore.getState().startDevServer("p1", "npm run dev\nevil")).toBeNull()
        expect(useStore.getState().startDevServer("p2", "npm run dev")).toBeNull()
        expect(useStore.getState().tabsByProject.p1).toHaveLength(1)
    })

    it("start spawns the pty itself when the project already has an active tab", () => {
        seed()
        created.length = 0
        const id = useStore.getState().startDevServer("p1", "npm run dev")
        expect(id).not.toBeNull()
        // The Terminal view's visible tab is left alone...
        expect(useStore.getState().activeTabByProject.p1).toBe("tab1")
        expect(useStore.getState().view).toBe("browser")
        // ...and the process is asked for now, not when its pane next mounts.
        expect(created).toHaveLength(1)
        expect(created[0]).toMatchObject({ id, initialCommand: "npm run dev", cwd: "/repo", projectId: "p1" })
        expect(created[0].shell).toBeTruthy()
    })

    it("a pane that never spawned is not alive, whatever it was launched with", () => {
        seed()
        useStore.setState((s) => ({
            termAgents: { ...s.termAgents, tNever: SHELL },
            termInit: { tNever: "npm run dev" },
            tabsByProject: {
                p1: [...s.tabsByProject.p1, { id: "tab3", name: "dev server 1", root: leaf("tNever") }]
            },
            devServerTerm: { p1: "tNever" }
        }))
        expect(useStore.getState().devServerAlive("p1", "npm run dev")).toBeNull()
    })

    it("the dev-server pane is saved without its command, so a restart does not re-run it", () => {
        seed()
        vi.useFakeTimers()
        let id: string | null = null
        try {
            useStore.setState((s) => ({ termInit: { ...s.termInit, tOther: "ssh box" } }))
            id = useStore.getState().startDevServer("p1", "npm run dev")
            vi.advanceTimersByTime(1000)
        } finally {
            vi.useRealTimers()
        }
        const w = saved as { termInit: Record<string, string>; tabsByProject: Record<string, unknown[]> }
        expect(id).not.toBeNull()
        expect(w.termInit[id!]).toBeUndefined()
        expect(w.termInit.tOther).toBe("ssh box")
        // In memory it keeps it: that is what identifies the pane this run.
        expect(useStore.getState().termInit[id!]).toBe("npm run dev")
    })

    it("a dev pane replaced by a second Start is saved without its command too", () => {
        seed()
        vi.useFakeTimers()
        let a: string | null = null
        let b: string | null = null
        try {
            a = useStore.getState().startDevServer("p1", "npm run dev")
            // A's shell exits: it is held for restart and stays in its tab.
            ptyExit({ id: a!, exitCode: 1 })
            b = useStore.getState().startDevServer("p1", "npm run dev")
            vi.advanceTimersByTime(1000)
        } finally {
            vi.useRealTimers()
        }
        expect(a).not.toBeNull()
        expect(b).not.toBe(a)
        expect(useStore.getState().tabsByProject.p1.some((t) => t.root.kind === "leaf" && t.root.termId === a)).toBe(
            true
        )
        const w = saved as { termInit: Record<string, string> }
        expect(w.termInit[a!]).toBeUndefined()
        expect(w.termInit[b!]).toBeUndefined()
    })

    // A transient dev server restored as a plain shell still titled "dev server
    // N" is a lie about what the pane is. It is not restored at all: the Browser
    // panel starts it again on demand.
    it("a dev-server pane is not saved into the tabs, so it is not restored as a dead shell", () => {
        seed()
        vi.useFakeTimers()
        let id: string | null = null
        try {
            id = useStore.getState().startDevServer("p1", "npm run dev")
            vi.advanceTimersByTime(1000)
        } finally {
            vi.useRealTimers()
        }
        const w = saved as { tabsByProject: Record<string, { root: { kind: string; termId?: string } }[]> }
        expect(id).not.toBeNull()
        expect(w.tabsByProject.p1.map((t) => t.root.termId)).toEqual(["tOld"])
        // In memory it is still there this run.
        expect(useStore.getState().tabsByProject.p1).toHaveLength(2)
    })

    it("a user's own tab that Start adopted keeps its place in the saved layout", () => {
        seed()
        useStore.setState((s) => ({
            termAgents: { ...s.termAgents, tMine: SHELL },
            termInit: { tMine: "npm run dev" },
            tabsByProject: {
                p1: [...s.tabsByProject.p1, { id: "tabM", name: "my shell", root: leaf("tMine") }]
            }
        }))
        useStore.getState().noteSpawnAttempt("tMine")
        // It has printed something, so it is not a never-started tab.
        ptyData({ id: "tMine", data: "$ " })
        vi.useFakeTimers()
        try {
            expect(useStore.getState().startDevServer("p1", "npm run dev")).toBe("tMine")
            // Adoption alone does not save; any persisted change does.
            useStore.getState().setBrowserUrl("p1", "http://localhost:1/")
            vi.advanceTimersByTime(1000)
        } finally {
            vi.useRealTimers()
        }
        const w = saved as {
            termInit: Record<string, string>
            tabsByProject: Record<string, { root: { termId?: string } }[]>
        }
        expect(w.tabsByProject.p1.map((t) => t.root.termId)).toEqual(["tOld", "tMine"])
        // Its command is still not saved: a restart must not re-run it.
        expect(w.termInit.tMine).toBeUndefined()
    })

    it("removing a project drops its browser state and dev-server record", async () => {
        seed()
        useStore.setState({
            browserState: {
                p1: { url: "http://localhost:3000/", recents: [], devCommand: "npm run dev" },
                p2: { url: "http://localhost:4000/", recents: [] }
            },
            devServerTerm: { p1: "tDev", p2: "tOther" }
        })
        await useStore.getState().removeProject("p1")
        const s = useStore.getState()
        expect(s.browserState.p1).toBeUndefined()
        expect(s.devServerTerm.p1).toBeUndefined()
        expect(s.browserState.p2).toBeDefined()
        expect(s.devServerTerm.p2).toBe("tOther")
    })

    it("removing a project keeps what another project wrote during the IPC", async () => {
        seed()
        useStore.setState({
            browserState: { p1: { url: "http://localhost:3000/", recents: [] } },
            devServerTerm: { p1: "tA" }
        })
        let release: () => void = () => undefined
        removeGate = new Promise<void>((r) => (release = r))
        const pending = useStore.getState().removeProject("p1")
        // Another project's panel writes while the remove is awaiting main.
        useStore.setState((s) => ({
            browserState: { ...s.browserState, p2: { url: "http://localhost:4000/", recents: [] } },
            devServerTerm: { ...s.devServerTerm, p2: "tB" }
        }))
        release()
        await pending
        removeGate = Promise.resolve()
        const s = useStore.getState()
        expect(s.browserState.p1).toBeUndefined()
        expect(s.browserState.p2?.url).toBe("http://localhost:4000/")
        expect(s.devServerTerm.p2).toBe("tB")
    })

    it("a pane's first spawn attempt is a store update, so liveness readers re-render", () => {
        seed()
        const before = useStore.getState().spawnSeq
        useStore.getState().noteSpawnAttempt("tFresh")
        expect(useStore.getState().spawnSeq).toBe(before + 1)
        useStore.getState().noteSpawnAttempt("tFresh")
        expect(useStore.getState().spawnSeq).toBe(before + 1)
    })

    it("setBrowserCurrent moves the current page without touching recents", () => {
        seed()
        const st = useStore.getState()
        st.setBrowserUrl("p1", "https://example.com/")
        st.setBrowserCurrent("p1", "http://localhost:5173/")
        const e = useStore.getState().browserState.p1
        expect(e.url).toBe("http://localhost:5173/")
        expect(e.recents).toEqual(["https://example.com/"])
        st.setBrowserCurrent("p1", "file:///c:/x")
        expect(useStore.getState().browserState.p1.url).toBe("http://localhost:5173/")
    })
})

describe("browserState pure helpers", () => {
    it("setCurrentUrl sets url only, for storable urls", () => {
        expect(setCurrentUrl(undefined, "http://localhost:3000/")).toEqual({
            url: "http://localhost:3000/",
            recents: []
        })
        const e = { url: "https://a.test/", recents: ["https://a.test/"] }
        expect(setCurrentUrl(e, "javascript:alert(1)")).toBe(e)
        expect(setCurrentUrl(e, "http://localhost:1/")).toEqual({ url: "http://localhost:1/", recents: e.recents })
    })

    it("withoutDevServerInit drops only the dev-server panes' commands", () => {
        const init = { a: "npm run dev", b: "ssh box", c: "pnpm dev" }
        expect(withoutDevServerInit(init, ["a", "c", "gone"])).toEqual({ b: "ssh box" })
        expect(withoutDevServerInit(init, [])).toBe(init)
    })
})
