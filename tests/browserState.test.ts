import { describe, it, expect, beforeAll, vi } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { leaf } from "../src/renderer/src/layout"
import { restoreBrowserState, validDevCommand, MAX_RECENTS } from "../src/renderer/src/browserState"
import { SEARCH_URL } from "../src/shared/browserInput"

let ptyExit: (e: { id: string; exitCode: number; stale?: boolean }) => void = () => undefined
let saved: unknown = null

/** Only the namespaces this path touches, as in tests/paneHold.test.ts. */
function stubApi(): void {
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            pty: {
                onData: (): (() => void) => (): void => undefined,
                onExit: (
                    fn: (e: { id: string; exitCode: number; stale?: boolean }) => void
                ): (() => void) => {
                    ptyExit = fn
                    return (): void => undefined
                },
                kill: (): void => undefined,
                input: (): void => undefined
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
                })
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
})
