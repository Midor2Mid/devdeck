import { stubApi } from "./helpers/stubApi"
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { useSettings } from "../src/renderer/src/settings"
import { leaf } from "../src/renderer/src/layout"
import { backgroundLine, HELPER_SETTLE_MS, HELPER_SILENCE_MS } from "../src/renderer/src/hookProgress"
import { ingest, setDeps } from "../src/main/attention"
import type { DeclaredSignal, HookFact } from "../src/shared/attention"

// The whole path: a Claude Code hook body into main's real `ingest`, out to the
// real store. The event order is the one captured from the CLI. Before this,
// "I started 2 helpers, back soon" reached the user as "finished and is waiting
// for you", and the real finish then raised nothing.

const T = "t-true"
const IDLE_MS = 1000
const toasts: string[] = []
let ptyData: (e: { id: string; data: string }) => void = () => undefined
let ptyExit: (e: { id: string; exitCode: number }) => void = () => undefined
let onFocus: () => void = () => undefined
const off = (): (() => void) => (): void => undefined

const sub = (id: string): object => ({ id, type: "subagent", status: "running", description: "x", agent_type: "Explore" })
const shell = (id: string): object => ({ id, type: "shell", status: "running", description: "x", command: "npm test" })
/** One hook body, carrying the pane's own credential unless told otherwise. */
const hook = (hook_event_name: string, more: object = {}, proven: string | null = T): void => {
    ingest({ hook_event_name, session_id: "s1", cwd: "/repo", ...more }, T, proven)
}
const status = (): string | undefined => useStore.getState().agentStatus[T]
const column = (): string => useStore.getState().boardTasks[0].column
const line = (): string | null => backgroundLine(useStore.getState().hooked[T])
const print = (data: string): void => ptyData({ id: T, data })
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

function startTurn(): void {
    hook("SessionStart", { source: "startup" })
    hook("UserPromptSubmit", { prompt: "go" })
}
/** The agent starts helpers and ends its turn. */
function stopWithHelpers(...ids: string[]): void {
    startTurn()
    for (const id of ids) hook("SubagentStart", { agent_id: id, agent_type: "Explore" })
    hook("Stop", { last_assistant_message: "Started, will report back", background_tasks: ids.map(sub) })
}

beforeAll(async () => {
    stubApi({
        pty: {
            onData: (f) => {
                ptyData = f as typeof ptyData
                return (): void => undefined
            },
            onExit: (f) => {
                ptyExit = f as typeof ptyExit
                return (): void => undefined
            },
            kill: (): void => undefined,
            input: (): void => undefined,
            buffer: async () => ({ buffer: "", exitCode: undefined })
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async (n) => {
                toasts.push((n as { body: string }).body)
                return { supported: true, error: null }
            },
            onActivate: off
        },
        attention: { onDeclared: off, onFact: off },
        triggers: { onFired: off },
        projects: { list: async () => ({ projects: [], activeId: null }), setActive: async (): Promise<void> => undefined },
        workspace: { load: async () => ({ ok: false as const, reason: "missing" as const }), save: (): void => undefined },
        settings: { save: (): void => undefined },
        mcpsrv: { status: async () => ({ running: true, port: 1 }) },
        ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] },
        git: { changes: async () => [], status: async () => ({ changes: 0 }) }
    })
    vi.stubGlobal("document", { hasFocus: () => false }) // the user is away
    Object.assign(window, {
        addEventListener: (type: string, fn: () => void) => {
            if (type === "focus") onFocus = fn
        }
    })
    await useStore.getState().init()
    setDeps({
        liveSessions: () => [{ id: T, cwd: "/repo", agentId: "claude" }],
        emit: (s: DeclaredSignal) => useStore.getState().noteDeclared(s),
        emitFact: (f: HookFact) => useStore.getState().noteHookFact(f)
    } as never)
})

beforeEach(() => {
    vi.useFakeTimers()
    onFocus() // a new absence
    useSettings.setState({
        agentIdleMs: IDLE_MS,
        notifications: { desktop: true, sound: false, waitingSound: false, waitingDesktop: true },
        mcpServer: { enabled: true, port: 1, token: "x", hooksAsked: true }
    })
    useStore.setState({
        view: "mission",
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: 1 }],
        termAgents: { [T]: "claude" },
        termCwd: { [T]: "/repo" },
        agentStatus: {},
        declared: {},
        hooked: {},
        paneHold: {},
        notifications: [],
        tabsByProject: { p1: [{ id: "tab1", name: "claude 1", root: leaf(T) }] },
        activeTabByProject: { p1: "tab1" },
        activePaneByProject: {},
        activity: [],
        pipelineRun: null,
        boardTasks: [{ id: "c1", projectId: "p1", title: "x", column: "doing", termId: T, createdAt: 1 }]
    })
    toasts.length = 0
})
afterEach(() => {
    ptyExit({ id: T, exitCode: 0 }) // drops every timer the case armed
    vi.useRealTimers()
})

describe("an agent that ends its turn with helpers running", () => {
    it("reads as working, says so, and raises nothing", () => {
        stopWithHelpers("a1", "a2")
        expect(status()).toBe("working")
        expect(line()).toBe("still working: 2 helpers running")
        expect(column()).toBe("doing")
        expect(toasts).toEqual([])
    })

    it("stays that way when the terminal prints and goes quiet", async () => {
        stopWithHelpers("a1")
        print("Waiting for 1 background agent\n")
        await wait(IDLE_MS * 5)
        expect(status()).toBe("working")
        expect(toasts).toEqual([])
    })

    it("raises exactly one notification, at the real finish", async () => {
        stopWithHelpers("a1")
        await wait(60_000)
        hook("SubagentStop", { agent_id: "a1", background_tasks: [sub("a1")] })
        await wait(400)
        hook("UserPromptSubmit", { prompt: "<task-notification>" })
        expect(toasts).toEqual([])
        hook("Stop", { last_assistant_message: "DONE", background_tasks: [] })
        expect(status()).toBe("waiting")
        expect(column()).toBe("review")
        expect(line()).toBeNull()
        await wait(HELPER_SETTLE_MS * 2)
        expect(toasts).toHaveLength(1)
        expect(toasts[0]).toContain("finished and is waiting for you")
    })

    it("counts down across several helpers, still one notification", async () => {
        stopWithHelpers("a1", "a2")
        hook("SubagentStop", { agent_id: "a1" })
        hook("UserPromptSubmit", { prompt: "<task-notification>" })
        hook("Stop", { background_tasks: [sub("a2")] })
        expect(line()).toBe("still working: 1 helper running")
        hook("SubagentStop", { agent_id: "a2" })
        hook("UserPromptSubmit", { prompt: "<task-notification>" })
        hook("Stop", { background_tasks: [] })
        expect(toasts).toHaveLength(1)
    })

    it("is not called stalled while its helpers work", async () => {
        print("starting\n")
        stopWithHelpers("a1")
        await wait(5 * 60_000)
        expect(useStore.getState().sessionTallies().get(T)).toEqual({ verdict: "working", want: null })
        expect(useStore.getState().wantsCount()).toBe(0)
    })

    it("a turn-end bell is not read as a question", () => {
        stopWithHelpers("a1")
        print("\u0007")
        expect(status()).toBe("working")
        expect(toasts).toEqual([])
    })

    it("typing into the pane does not end it", async () => {
        stopWithHelpers("a1")
        useStore.getState().notePaneInput(T)
        print("contin")
        await wait(IDLE_MS * 3)
        expect(status()).toBe("working")
        expect(toasts).toEqual([])
    })
})

describe("Claude's own idle reminder", () => {
    it("adds no second notification a minute after the finish", () => {
        startTurn()
        hook("Stop", { background_tasks: [] })
        hook("Notification", { notification_type: "idle_prompt", message: "Claude is waiting for your input" })
        expect(status()).toBe("waiting")
        expect(toasts).toHaveLength(1)
    })
})

describe("questions always get through", () => {
    it("a helper's permission prompt, over the hook", async () => {
        stopWithHelpers("a1")
        hook("Notification", { notification_type: "worker_permission_prompt", message: "needs permission for Bash" })
        expect(status()).toBe("attention")
        expect(toasts).toHaveLength(1)
        // Answered: back to working, and the helper is still counted.
        useStore.getState().notePaneInput(T)
        print("ok\n")
        await wait(IDLE_MS * 3)
        expect(status()).toBe("working")
        expect(line()).toBe("still working: 1 helper running")
        expect(toasts).toHaveLength(1)
    })

    it("a prompt on the screen that no hook reported", async () => {
        stopWithHelpers("a1")
        print("Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No\r\n")
        await wait(IDLE_MS * 2)
        expect(status()).toBe("attention")
        expect(toasts).toHaveLength(1)
    })
})

describe("a prompt answered before the turn ended", () => {
    it("is not raised again because it is still in the scrollback", async () => {
        startTurn()
        print("Do you want to edit x.ts?\r\n❯ 1. Yes\r\n  2. No\r\n")
        useStore.getState().notePaneInput(T)
        hook("Stop", { background_tasks: [sub("a1")] })
        print("1 helper running\n")
        await wait(IDLE_MS * 3)
        expect(status()).toBe("working")
        expect(toasts).toEqual([])
    })
})

describe("when the events do not come", () => {
    it("the last helper ends and the agent never picks it up: hand it over", async () => {
        stopWithHelpers("a1")
        hook("SubagentStop", { agent_id: "a1" })
        await wait(HELPER_SETTLE_MS - 100)
        expect(toasts).toEqual([])
        await wait(200)
        expect(status()).toBe("waiting")
        expect(column()).toBe("review")
        expect(line()).toBeNull()
        expect(toasts).toHaveLength(1)
    })

    it("a helper that goes silent for good is reported as that, not as finished", async () => {
        stopWithHelpers("a1")
        await wait(HELPER_SILENCE_MS - 1000)
        expect(status()).toBe("working")
        await wait(2000)
        expect(status()).toBe("waiting")
        expect(column()).toBe("doing")
        expect(toasts).toHaveLength(1)
        expect(toasts[0]).toContain("quiet for 30 minutes")
        expect(toasts[0]).not.toContain("finished")
    })

    it("still tells you if it does finish after that", async () => {
        stopWithHelpers("a1")
        await wait(HELPER_SILENCE_MS + 1000)
        hook("SubagentStop", { agent_id: "a1" })
        hook("UserPromptSubmit", { prompt: "<task-notification>" })
        hook("Stop", { background_tasks: [] })
        expect(toasts).toHaveLength(2)
        expect(toasts[1]).toContain("finished and is waiting for you")
    })

    it("output from the pane restarts that clock", async () => {
        stopWithHelpers("a1")
        await wait(HELPER_SILENCE_MS / 2)
        print("still at it\n")
        await wait(HELPER_SILENCE_MS / 2 + 1000)
        expect(status()).toBe("working")
        await wait(HELPER_SILENCE_MS / 2)
        expect(status()).toBe("waiting")
    })

    it("a process that dies leaves nothing running and nothing to say", async () => {
        stopWithHelpers("a1")
        ptyExit({ id: T, exitCode: 1 })
        await wait(HELPER_SILENCE_MS * 2)
        expect(line()).toBeNull()
        expect(toasts).toEqual([])
    })

    it("a listener restart falls back to the quiet rule instead of 'working' for ever", async () => {
        stopWithHelpers("a1")
        useSettings.setState((s) => ({ listenerEpoch: s.listenerEpoch + 1 }))
        await wait(HELPER_SETTLE_MS + 100)
        expect(status()).toBe("waiting")
    })

    it("a hook that cannot prove its pane keeps the old reading", () => {
        hook("Stop", { background_tasks: [sub("a1")] }, null)
        expect(status()).toBe("waiting")
    })

    // docs/attention-hooks.md: a pane with hand-written hooks as well reports
    // every event twice, and the second copy cannot prove its pane.
    it.each(["before", "after"])("an unproven copy arriving %s the proven one changes nothing", (order) => {
        startTurn()
        const body = { background_tasks: [sub("a1")] }
        for (const proven of order === "before" ? [null, T] : [T, null]) hook("Stop", body, proven)
        expect(status()).toBe("working")
        expect(toasts).toEqual([])
    })
})

describe("an agent that ends its turn with a command running", () => {
    it("is waiting, and says a command runs without guessing whether it ends", () => {
        startTurn()
        hook("Stop", { background_tasks: [shell("b1")] })
        expect(status()).toBe("waiting")
        expect(line()).toBe("1 command running")
        expect(toasts).toHaveLength(1)
        expect(toasts[0]).toContain("ended its turn - 1 task still running")
        expect(toasts[0]).not.toContain("finished")
    })

    it("still tells you when that command ends and the agent finishes", () => {
        startTurn()
        hook("Stop", { background_tasks: [shell("b1")] })
        hook("UserPromptSubmit", { prompt: "<task-notification>" })
        hook("Stop", { background_tasks: [] })
        expect(toasts).toHaveLength(2)
        expect(toasts[1]).toContain("finished and is waiting for you")
    })
})
