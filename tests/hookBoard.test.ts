import { stubApi } from "./helpers/stubApi"
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest"
import { useStore, actedAfter, SHELL } from "../src/renderer/src/store"
import { useSettings } from "../src/renderer/src/settings"
import { useConfirm } from "../src/renderer/src/confirm"
import { HOOKS_CONSENT } from "../src/renderer/src/hooksConsent"
import { HOOKED_QUIET_FALLBACK_MS } from "../src/renderer/src/hookProgress"
import { captureBaseline, forgetSignals } from "../src/renderer/src/agentSignals"
import { leaf } from "../src/renderer/src/layout"
import type { BoardColumn } from "../src/renderer/src/board"
import type { DeclaredSignal, HookFact } from "../src/shared/attention"

// Board and pipeline behaviour for a HOOKED pane: its agent declares the end of
// its turn, so the card moves on a declared Stop and NOT on the quiet timer,
// and a pipeline step waits on that Stop. An un-hooked pane keeps the evidence
// rule from tests/cardReview.test.ts, unchanged.

const TERM = "t-hooked"
const CWD = "/repo"
const IDLE_MS = 20

let gitChanges: () => Promise<{ path: string }[]> = async () => []
let ptyData: (e: { id: string; data: string }) => void = () => undefined
let ptyExit: (e: { id: string; exitCode: number; stale?: boolean; started?: boolean }) => void = () => undefined
let factSink: (f: HookFact) => void = () => undefined
const inputs: { id: string; data: string }[] = []
/** Every listener call the settings store made, in order. */
const listenerCalls: string[] = []

function installStub(): void {
    stubApi({
        pty: {
            onData: (fn) => {
                ptyData = fn as typeof ptyData
                return (): void => undefined
            },
            onExit: (fn) => {
                ptyExit = fn as typeof ptyExit
                return (): void => undefined
            },
            kill: (): void => undefined,
            input: (id: string, data: string): void => {
                inputs.push({ id, data })
            },
            buffer: async () => ({ buffer: "", exitCode: undefined })
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async () => ({ supported: true, error: null }),
            onActivate: (): (() => void) => (): void => undefined
        },
        attention: {
            onDeclared: (): (() => void) => (): void => undefined,
            onFact: (fn) => {
                factSink = fn as typeof factSink
                return (): void => undefined
            }
        },
        triggers: { onFired: (): (() => void) => (): void => undefined },
        projects: {
            list: async () => ({ projects: [], activeId: null }),
            setActive: async (): Promise<void> => undefined
        },
        workspace: {
            load: async () => ({ ok: false as const, reason: "missing" as const }),
            save: (): void => undefined
        },
        settings: { save: (): void => undefined },
        mcpsrv: {
            start: async (cfg: { port: number; token: string }) => {
                listenerCalls.push(`start:${cfg.port}`)
                return { ok: true, running: true, port: cfg.port }
            },
            stop: async () => {
                listenerCalls.push("stop")
                return { running: false, port: null }
            },
            status: async () => ({ running: true, port: 8787 })
        },
        ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] },
        usage: { window: async () => ({ label: "", input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0 }) },
        git: {
            changes: (): Promise<{ path: string }[]> => gitChanges(),
            status: async () => ({ changes: 0 })
        }
    })
}

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
const columnOf = (id: string): BoardColumn | undefined =>
    useStore.getState().boardTasks.find((t) => t.id === id)?.column

const declared = (over: Partial<DeclaredSignal> = {}): DeclaredSignal => ({
    termId: TERM,
    state: "waiting",
    matchedBy: "session-token",
    at: Date.now(),
    event: "Stop",
    ...over
})
const sessionStart = (termId = TERM): HookFact => ({ termId, kind: "session-start", matchedBy: "session-token", at: Date.now() })

function seedSession(): void {
    useStore.setState({
        view: "mission",
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: CWD, addedAt: Date.now() }],
        termAgents: { [TERM]: "claude", "t-shell": SHELL, "t-codex": "codex" },
        termCwd: { [TERM]: CWD },
        agentStatus: {},
        declared: {},
        hooked: {},
        tabsByProject: { p1: [{ id: "tab1", name: "claude 1", root: leaf(TERM) }] },
        activeTabByProject: { p1: "tab1" },
        activePaneByProject: {},
        notifications: [],
        activity: [],
        pipelineRun: null,
        boardTasks: [
            { id: "c1", projectId: "p1", title: "Fix the login redirect", column: "doing", termId: TERM, createdAt: Date.now() }
        ]
    })
}

async function seedEvidence(): Promise<void> {
    // Clean baseline, then a new file: the evidence that moves an UN-hooked card.
    gitChanges = async () => []
    captureBaseline(TERM, CWD)
    await tick()
    gitChanges = async () => [{ path: "src/new.ts" }]
}

describe("a hooked Board card", () => {
    beforeAll(async () => {
        installStub()
        await useStore.getState().init()
    })

    beforeEach(() => {
        inputs.length = 0
        useSettings.setState({
            agentIdleMs: IDLE_MS,
            notifications: { desktop: false, sound: false, waitingSound: false, waitingDesktop: false },
            mcpServer: { enabled: true, port: 8787, token: "tok", hooksAsked: true }
        })
        seedSession()
    })

    afterEach(() => {
        forgetSignals(TERM)
    })

    it("an un-hooked card still moves on quiet + evidence (control)", async () => {
        await seedEvidence()
        ptyData({ id: TERM, data: "working on it\n" })
        await tick(IDLE_MS * 4)
        expect(columnOf("c1")).toBe("review")
    })

    it("a hooked card does NOT move on the quiet timer, evidence or not", async () => {
        factSink(sessionStart())
        expect(useStore.getState().isHooked(TERM)).toBe(true)
        await seedEvidence()
        ptyData({ id: TERM, data: "running the tests\n" })
        await tick(IDLE_MS * 4)
        expect(columnOf("c1")).toBe("doing")
        // The status axis is untouched: quiet still reads as waiting there.
        expect(useStore.getState().agentStatus[TERM]).toBe("waiting")
    })

    it("moves to Review on a declared Stop, with no file-change evidence asked for", async () => {
        factSink(sessionStart())
        useStore.getState().noteDeclared(declared())
        expect(columnOf("c1")).toBe("review")
        expect(useStore.getState().hooked[TERM]?.stops).toBe(1)
    })

    it("does not move on a hand-back that is not a Stop, nor on a question", () => {
        useStore.getState().noteDeclared(declared({ event: "Notification" }))
        expect(columnOf("c1")).toBe("doing")
        useStore.getState().noteDeclared(declared({ state: "attention", event: "Notification" }))
        expect(columnOf("c1")).toBe("doing")
    })

    it("falls back to the quiet rule once the listener is switched off", async () => {
        // No Stop can arrive any more, so waiting for one would strand the card.
        factSink(sessionStart())
        useSettings.setState({ mcpServer: { enabled: false, port: 8787, token: "tok", hooksAsked: true } })
        expect(useStore.getState().isHooked(TERM)).toBe(false)
        await seedEvidence()
        ptyData({ id: TERM, data: "more\n" })
        await tick(IDLE_MS * 4)
        expect(columnOf("c1")).toBe("review")
    })

    it("keeps the declared state when inference rewrites the status", () => {
        useStore.getState().noteDeclared(declared({ state: "working", event: "UserPromptSubmit" }))
        ptyData({ id: TERM, data: "output\n" })
        // `declared` (the status provenance) is dropped by the inferred write...
        expect(useStore.getState().declared[TERM]).toBeUndefined()
        // ...but the Board's record of what the agent said is not.
        expect(useStore.getState().hooked[TERM]?.last?.state).toBe("working")
    })

    it("counts sub-agents from facts, and ignores facts about a shell pane", () => {
        factSink({ termId: TERM, kind: "subagent-start", matchedBy: "session-token", at: 1, subagentId: "a" })
        factSink({ termId: TERM, kind: "subagent-start", matchedBy: "session-token", at: 2, subagentId: "b" })
        expect(useStore.getState().hooked[TERM]?.subagents).toEqual(["a", "b"])
        factSink(sessionStart("t-shell"))
        expect(useStore.getState().hooked["t-shell"]).toBeUndefined()
    })

    it("forgets the record when the process exits", () => {
        factSink(sessionStart())
        ptyExit({ id: TERM, exitCode: 0 })
        expect(useStore.getState().hooked[TERM]).toBeUndefined()
    })

    // Security review S1: a hook on the SHARED token can name any pane (any
    // agent pane or child process holds that token), so it may paint a status
    // but must never count for the pane it names.
    it("a Stop on the shared token (session-env) paints status but never files the card", () => {
        factSink(sessionStart())
        useStore.getState().noteDeclared(declared({ matchedBy: "session-env" }))
        expect(useStore.getState().agentStatus[TERM]).toBe("waiting")
        expect(columnOf("c1")).toBe("doing")
        expect(useStore.getState().hooked[TERM]?.stops).toBe(0)
    })

    it("a session start on the shared token never marks a pane hooked", () => {
        factSink({ ...sessionStart(), matchedBy: "session-env" })
        expect(useStore.getState().isHooked(TERM)).toBe(false)
    })

    it("even a proven session start never marks a non-Claude pane hooked", () => {
        // Codex is not launched with DevDeck's hooks and never sends a Stop: a
        // hooked Codex pane would hang its pipeline step and strand its card.
        factSink(sessionStart("t-codex"))
        useStore.getState().noteDeclared(declared({ termId: "t-codex" }))
        expect(useStore.getState().hooked["t-codex"]).toBeUndefined()
        expect(useStore.getState().isHooked("t-codex")).toBe(false)
    })

    // Review I1: a listener restart (port or token change, or off/on) mints a
    // new hook secret; a pane hooked before it can no longer be heard.
    it("a pane hooked before a listener restart falls back to the quiet rule", async () => {
        factSink(sessionStart())
        expect(useStore.getState().isHooked(TERM)).toBe(true)
        useSettings.setState((s) => ({ listenerEpoch: s.listenerEpoch + 1 }))
        expect(useStore.getState().isHooked(TERM)).toBe(false)
        await seedEvidence()
        ptyData({ id: TERM, data: "still going\n" })
        await tick(IDLE_MS * 4)
        expect(columnOf("c1")).toBe("review")
    })

    // The same rule, through the REAL settings paths rather than a hand-set
    // epoch: every start or stop the store asks of the listener (each of which
    // mints or drops main's hook secret - pinned in attentionHook.test.ts
    // "listener restarts") must move the epoch.
    it("a port change, a stop and a consent enable each bump the epoch through the real paths", async () => {
        listenerCalls.length = 0
        factSink(sessionStart())
        expect(useStore.getState().isHooked(TERM)).toBe(true)
        const e0 = useSettings.getState().listenerEpoch

        useSettings.getState().setMcpServer({ port: 8790 })
        // Debounced: an edit alone neither restarts the listener nor moves
        // the epoch; the restart 300 ms later does both.
        expect(listenerCalls).toEqual([])
        expect(useSettings.getState().listenerEpoch).toBe(e0)
        await tick(320)
        expect(listenerCalls).toEqual(["start:8790"])
        expect(useSettings.getState().listenerEpoch).toBe(e0 + 1)
        expect(useStore.getState().isHooked(TERM)).toBe(false)

        factSink(sessionStart())
        expect(useStore.getState().isHooked(TERM)).toBe(true)
        useSettings.getState().setMcpServer({ enabled: false })
        await tick(320)
        expect(listenerCalls.at(-1)).toBe("stop")
        expect(useSettings.getState().listenerEpoch).toBe(e0 + 2)

        expect(await useSettings.getState().enableMcpServerNow()).toBe(true)
        expect(listenerCalls.at(-1)).toBe("start:8790")
        expect(useSettings.getState().listenerEpoch).toBe(e0 + 3)
        // A pane hooked two runs ago is still not heard after re-enabling.
        expect(useStore.getState().isHooked(TERM)).toBe(false)
    })

    it("a burst of port edits restarts the listener once, on the last port", async () => {
        useSettings.setState((s) => ({ mcpServer: { ...s.mcpServer, enabled: true, token: "t" } }))
        listenerCalls.length = 0
        const e0 = useSettings.getState().listenerEpoch
        for (const port of [8791, 8792, 8793]) useSettings.getState().setMcpServer({ port })
        await tick(320)
        expect(listenerCalls).toEqual(["start:8793"])
        expect(useSettings.getState().listenerEpoch).toBe(e0 + 1)
    })

    it("says so when a listener restart leaves running hooked panes unheard (S3)", async () => {
        const { useToasts } = await import("../src/renderer/src/toast")
        useToasts.setState({ toasts: [] })
        factSink(sessionStart())
        useSettings.setState((s) => ({ listenerEpoch: s.listenerEpoch + 1 }))
        const texts = useToasts.getState().toasts.map((t) => t.text)
        expect(texts.some((t) => t.includes("1 Claude pane can no longer report") && t.includes("Restart"))).toBe(true)
    })

    it("records an act after the declaration, which withdraws it from the card", () => {
        const at = Date.now() - 10
        useStore.getState().noteDeclared(declared({ state: "attention", event: "Notification", at }))
        expect(actedAfter(TERM, at)).toBe(false)
        useStore.getState().replySession(TERM, "yes")
        expect(actedAfter(TERM, at)).toBe(true)
    })
})

describe("a pipeline step on a hooked pane", () => {
    beforeEach(() => {
        installStub()
        inputs.length = 0
        useSettings.setState({
            agentIdleMs: IDLE_MS,
            notifications: { desktop: false, sound: false, waitingSound: false, waitingDesktop: false },
            mcpServer: { enabled: true, port: 8787, token: "tok", hooksAsked: true },
            pipelines: [
                {
                    id: "pl",
                    name: "Hooked run",
                    steps: [{ id: "s1", title: "Write", agentId: "claude", prompt: "do the thing", fresh: true }]
                }
            ]
        })
        seedSession()
        useStore.setState({ boardTasks: [] })
    })

    it("never hangs: with no Stop, a long unbroken quiet ends the step", async () => {
        vi.useFakeTimers()
        try {
            void useStore.getState().runPipeline("pl", true)
            await vi.advanceTimersByTimeAsync(3500)
            const termId = inputs.find((i) => i.data.startsWith("do the thing"))!.id
            factSink(sessionStart(termId))
            useStore.setState((s) => ({ agentStatus: { ...s.agentStatus, [termId]: "waiting" } }))
            await vi.advanceTimersByTimeAsync(HOOKED_QUIET_FALLBACK_MS - 60_000)
            expect(useStore.getState().pipelineRun?.steps[0].status).toBe("running")
            // Just past the fallback; a finished run clears itself 4 s later.
            await vi.advanceTimersByTimeAsync(61_000)
            expect(useStore.getState().pipelineRun?.steps[0].status).toBe("done")
        } finally {
            useStore.getState().stopPipeline()
            vi.useRealTimers()
        }
    })

    it("a forged Stop on the shared token does not end the step (S1)", async () => {
        vi.useFakeTimers()
        try {
            void useStore.getState().runPipeline("pl", true)
            await vi.advanceTimersByTimeAsync(3500)
            const termId = inputs.find((i) => i.data.startsWith("do the thing"))!.id
            factSink(sessionStart(termId))
            useStore.setState((s) => ({ agentStatus: { ...s.agentStatus, [termId]: "working" } }))
            useStore.getState().noteDeclared(declared({ termId, matchedBy: "session-env", at: Date.now() }))
            // The forged Stop paints "waiting"; reset it to working as the real
            // agent's next byte would, and nothing must have finished.
            useStore.setState((s) => ({ agentStatus: { ...s.agentStatus, [termId]: "working" } }))
            await vi.advanceTimersByTimeAsync(5000)
            expect(useStore.getState().pipelineRun?.steps[0].status).toBe("running")
        } finally {
            useStore.getState().stopPipeline()
            vi.useRealTimers()
        }
    })

    // Review I3: the consent is asked BEFORE the run, not by the pane mid-step,
    // so the step's first-byte wait never races a dialog.
    it("asks the hooks consent before the first step when the listener is off", async () => {
        useSettings.setState({ mcpServer: { enabled: false, port: 8787, token: "tok" } })
        const { __setSettingsLoadedForTest } = await import("../src/renderer/src/settings")
        __setSettingsLoadedForTest(true)
        useConfirm.setState({ current: null })
        void useStore.getState().runPipeline("pl", true)
        await vi.waitFor(() => expect(useConfirm.getState().current?.title).toBe(HOOKS_CONSENT.title))
        // Nothing launched or typed while the question is open.
        expect(inputs).toEqual([])
        expect(useStore.getState().pipelineRun).toBeNull()
        useConfirm.getState().answer(false)
        await vi.waitFor(() => expect(useStore.getState().pipelineRun).not.toBeNull())
        expect(useSettings.getState().mcpServer.hooksAsked).toBe(true)
        useStore.getState().stopPipeline()
        __setSettingsLoadedForTest(false)
    })

    it("waits for a declared Stop, not for the quiet", async () => {
        vi.useFakeTimers()
        try {
            void useStore.getState().runPipeline("pl", true)
            // The new pane never prints (nothing spawns in a test), so the
            // first-byte wait times out and the prompt goes in.
            await vi.advanceTimersByTimeAsync(3500)
            const sent = inputs.find((i) => i.data.startsWith("do the thing"))
            expect(sent).toBeTruthy()
            const termId = sent!.id
            factSink(sessionStart(termId))
            useStore.setState((s) => ({ agentStatus: { ...s.agentStatus, [termId]: "waiting" } }))

            // Quiet and "waiting" for well past the old 1.5 s rule: still running.
            await vi.advanceTimersByTimeAsync(6000)
            expect(useStore.getState().pipelineRun?.steps[0].status).toBe("running")

            useStore.getState().noteDeclared(declared({ termId, at: Date.now() }))
            await vi.advanceTimersByTimeAsync(1000)
            expect(useStore.getState().pipelineRun?.steps[0].status).toBe("done")
        } finally {
            useStore.getState().stopPipeline()
            vi.useRealTimers()
        }
    })
})
