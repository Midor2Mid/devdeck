import { stubApi, clearApi } from "./helpers/stubApi"
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { useSettings, type AgentPreset } from "../src/renderer/src/settings"
import { useConfirm } from "../src/renderer/src/confirm"
import type { BoardTask } from "../src/renderer/src/board"
import { boardWatchList, isClaudeCommand, restoreBoardPrefs } from "../src/renderer/src/board"
import type { ActivitySummary } from "../src/shared/boardActivity"
import type { WatchEntry } from "../src/shared/boardWatch"

const watch = vi.fn<(entries: WatchEntry[]) => void>()
const save = vi.fn<(w: unknown) => void>()
const worktreeAdd = vi.fn<(path: string, title: string) => Promise<{ ok: boolean; path?: string; error?: string }>>()
let loadData: unknown = null

/** Only the namespaces init() and these paths touch, as in tests/paneHold.test.ts. */
function installStub(): void {
    stubApi({
        pty: {
            onData: (): (() => void) => (): void => undefined,
            onExit: (): (() => void) => (): void => undefined,
            kill: (): void => undefined,
            input: (): void => undefined,
            // whenReady's deadline fallback: an empty buffer is "never spoke".
            buffer: async (): Promise<{ buffer: string; exitCode: number | undefined }> => ({
                buffer: "",
                exitCode: undefined
            })
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async () => ({ supported: true, error: null }),
            onActivate: (): (() => void) => (): void => undefined
        },
        attention: { onDeclared: (): (() => void) => (): void => undefined },
        triggers: { onFired: (): (() => void) => (): void => undefined },
        projects: {
            setActive: async (): Promise<void> => undefined,
            list: async () => ({
                projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: 1 }],
                activeId: "p1"
            })
        },
        workspace: {
            load: async () =>
                loadData === null
                    ? { ok: false as const, reason: "missing" as const }
                    : { ok: true as const, data: loadData },
            save
        },
        settings: { save: (): void => undefined },
        ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] },
        git: { changes: async (): Promise<{ path: string }[]> => [], worktreeAdd },
        boardActivity: { watch, onChanged: (): (() => void) => (): void => undefined }
    })
}

function preset(id: string, command: string): AgentPreset {
    return {
        id,
        name: id,
        command,
        resumeArgs: "",
        badge: "",
        apiKeyEnv: "",
        model: "",
        modelEnv: "",
        icon: "",
        category: "",
        runMode: "agent"
    }
}

function card(over: Partial<BoardTask> = {}): BoardTask {
    return { id: "c1", projectId: "p1", title: "Fix it", column: "todo", createdAt: 1, ...over }
}

const SUMMARY: ActivitySummary = {
    phase: "editing",
    lastAction: "Edited store.ts",
    edits: 3,
    commands: 1,
    reads: 4,
    files: 2,
    lastCheck: null,
    partial: false,
    updatedAt: 1000
}

// The real dispatch, kept so tests that stub it can put it back.
let realDispatch: ReturnType<typeof useStore.getState>["dispatchBoardTask"]

beforeAll(async () => {
    installStub()
    await useStore.getState().init()
    realDispatch = useStore.getState().dispatchBoardTask
})

beforeEach(() => {
    useConfirm.setState({ current: null })
    useSettings.setState({
        agents: [preset("claude", "claude"), preset("codex", "codex")],
        routingRules: [],
        defaultAgentId: "claude"
    })
    useStore.setState({
        projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: 1 }],
        boardTasks: [card()],
        boardPrefs: {},
        startingCards: {},
        failedStarts: {},
        termAgents: {},
        activity: [],
        dispatchBoardTask: realDispatch
    })
    watch.mockClear()
    worktreeAdd.mockReset()
})

/** Replace dispatch with a controllable stub; resolves with whatever `settle` is given. */
function stubDispatch(): { calls: unknown[][]; settle: (ok: boolean) => void } {
    let settle: (ok: boolean) => void = () => undefined
    const calls: unknown[][] = []
    useStore.setState({
        dispatchBoardTask: (...args: unknown[]) => {
            calls.push(args)
            return new Promise<boolean>((res) => {
                settle = (ok) => {
                    // What the real dispatch does on success: it is the one that moves the card.
                    if (ok) {
                        useStore.setState((s) => ({
                            boardTasks: s.boardTasks.map((t) => (t.id === args[0] ? { ...t, column: "doing" as const } : t))
                        }))
                    }
                    res(ok)
                }
            })
        }
    })
    return { calls, settle: (ok) => settle(ok) }
}

const colOf = (id: string): string | undefined => useStore.getState().boardTasks.find((t) => t.id === id)?.column

describe("moveOrStart", () => {
    it("autoStart off: drop into doing only moves", async () => {
        const d = stubDispatch()
        await useStore.getState().moveOrStart("c1", "doing")
        expect(d.calls).toHaveLength(0)
        expect(colOf("c1")).toBe("doing")
    })

    it("autoStart on: never-dispatched card dispatches with the project's worktree pref and stays in todo until dispatch moves it", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useStore.getState().setBoardPref("p1", "worktree", true)
        const d = stubDispatch()
        const done = useStore.getState().moveOrStart("c1", "doing")
        expect(d.calls).toEqual([["c1", { worktree: true }]])
        expect(colOf("c1")).toBe("todo")
        // Not "Starting…" until the real dispatch's confirm is answered; the
        // stub never asks, so the card stays as it was.
        expect(useStore.getState().startingCards.c1).toBeUndefined()
        d.settle(true)
        await done
        expect(colOf("c1")).toBe("doing")
        expect(useStore.getState().startingCards.c1).toBeUndefined()
    })

    it("dispatch refused leaves card in todo and clears starting", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const d = stubDispatch()
        const done = useStore.getState().moveOrStart("c1", "doing")
        d.settle(false)
        await done
        expect(colOf("c1")).toBe("todo")
        expect(useStore.getState().startingCards.c1).toBeUndefined()
    })

    it("already-dispatched card dropped into doing never re-dispatches", async () => {
        useStore.setState({ boardTasks: [card({ column: "review", termId: "t1", dispatchedAt: 5 })] })
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const d = stubDispatch()
        await useStore.getState().moveOrStart("c1", "doing")
        expect(d.calls).toHaveLength(0)
        expect(colOf("c1")).toBe("doing")
    })

    it("second drop while starting is ignored", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const d = stubDispatch()
        const first = useStore.getState().moveOrStart("c1", "doing")
        await useStore.getState().moveOrStart("c1", "doing")
        expect(d.calls).toHaveLength(1)
        // Ignored, not demoted to a plain move: the card is still waiting on its dispatch.
        expect(colOf("c1")).toBe("todo")
        d.settle(true)
        await first
    })

    it("a cancelled auto-start leaves the card in Todo with no failure line", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const done = useStore.getState().moveOrStart("c1", "doing")
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(false)
        await done
        expect(colOf("c1")).toBe("todo")
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
        expect(useStore.getState().startingCards.c1).toBeUndefined()
    })

    it("a no-preset refusal sets no failure flag (the control row's hint explains it)", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useSettings.setState({ agents: [{ ...preset("sh", "bash"), runMode: "normal" }], defaultAgentId: "" })
        await useStore.getState().moveOrStart("c1", "doing")
        expect(colOf("c1")).toBe("todo")
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
    })

    it("a silent worktree failure flags the card, and the next attempt clears it", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useStore.getState().setBoardPref("p1", "worktree", true)
        worktreeAdd.mockResolvedValue({ ok: false, error: "not a repo" })
        const done = useStore.getState().moveOrStart("c1", "doing")
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(true)
        await done
        expect(colOf("c1")).toBe("todo")
        expect(useStore.getState().failedStarts.c1).toBe(true)
        // The next attempt clears it while it runs, whatever it then returns.
        const d = stubDispatch()
        const again = useStore.getState().moveOrStart("c1", "doing")
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
        d.settle(false)
        await again
        // A plain false from dispatch is not a failure claim on its own.
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
    })

    it("a manual Dispatch that fails silently also flags the card", async () => {
        worktreeAdd.mockResolvedValue({ ok: false, error: "not a repo" })
        const p = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(true)
        await expect(p).resolves.toBe(false)
        expect(useStore.getState().failedStarts.c1).toBe(true)
    })

    it("a plain move clears the failure flag", async () => {
        useStore.setState({ failedStarts: { c1: true } })
        await useStore.getState().moveOrStart("c1", "review")
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
    })

    it("the card's own Dispatch clears the failure flag", async () => {
        useStore.setState({ failedStarts: { c1: true } })
        const p = useStore.getState().dispatchBoardTask("c1", { worktree: false })
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(false)
        await p
    })

    it("a throwing dispatch clears starting, flags the card and does not reject", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useStore.setState({
            dispatchBoardTask: async () => {
                throw new Error("boom")
            }
        })
        await expect(useStore.getState().moveOrStart("c1", "doing")).resolves.toBeUndefined()
        expect(useStore.getState().startingCards.c1).toBeUndefined()
        expect(useStore.getState().failedStarts.c1).toBe(true)
        expect(colOf("c1")).toBe("todo")
    })

    it("an undispatched card already in Doing, dropped on Doing, dispatches when the switch is on", async () => {
        useStore.setState({ boardTasks: [card({ column: "doing" })] })
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const d = stubDispatch()
        const done = useStore.getState().moveOrStart("c1", "doing")
        expect(d.calls).toEqual([["c1", { worktree: false }]])
        d.settle(true)
        await done
    })

    it("starting clears as soon as the real dispatch puts the card in Doing, before the prompt is sent", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const done = useStore.getState().moveOrStart("c1", "doing")
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        // The card under the dialog is unchanged while you decide.
        expect(useStore.getState().startingCards.c1).toBeUndefined()
        useConfirm.getState().answer(true)
        await vi.waitFor(() => expect(colOf("c1")).toBe("doing"))
        // Still waiting on the CLI's first byte, but no longer "Starting…" and
        // no longer swallowing moves: a move now is a plain move.
        expect(useStore.getState().startingCards.c1).toBeUndefined()
        await useStore.getState().moveOrStart("c1", "review")
        expect(colOf("c1")).toBe("review")
        await done
        expect(useStore.getState().failedStarts.c1).toBeUndefined()
    })

    it("a move to any other column with autoStart on is a plain move", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        const d = stubDispatch()
        await useStore.getState().moveOrStart("c1", "review")
        expect(d.calls).toHaveLength(0)
        expect(colOf("c1")).toBe("review")
    })
})

describe("applyActivity", () => {
    it("activity for unknown card id is ignored", () => {
        const before = useStore.getState().boardTasks
        useStore.getState().applyActivity("nope", SUMMARY)
        expect(useStore.getState().boardTasks).toBe(before)
    })

    it("sets the summary on a known card", () => {
        useStore.getState().applyActivity("c1", SUMMARY)
        expect(useStore.getState().boardTasks[0].activity).toEqual(SUMMARY)
    })
})

describe("persistence", () => {
    it("boardPrefs and card activity persist and restore; corrupt values are dropped", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useStore.getState().applyActivity("c1", SUMMARY)
        save.mockClear()
        useStore.getState().flush()
        const written = save.mock.calls.at(-1)?.[0] as { boardPrefs: unknown; boardTasks: BoardTask[] }
        expect(written.boardPrefs).toEqual({ p1: { autoStart: true, worktree: false } })
        expect(written.boardTasks[0].activity).toEqual(SUMMARY)

        loadData = {
            boardPrefs: {
                p1: { autoStart: true, worktree: "yes", extra: 1 },
                p2: "junk",
                p3: { worktree: true }
            },
            boardTasks: [
                card({ id: "good", activity: SUMMARY }),
                card({ id: "bad", activity: { phase: "dancing" } as unknown as ActivitySummary })
            ]
        }
        await useStore.getState().init()
        loadData = null
        const s = useStore.getState()
        expect(s.boardPrefs).toEqual({
            p1: { autoStart: true, worktree: false },
            p3: { autoStart: false, worktree: true }
        })
        expect(s.boardTasks.find((t) => t.id === "good")?.activity).toEqual(SUMMARY)
        const bad = s.boardTasks.find((t) => t.id === "bad")
        expect(bad).toBeDefined()
        expect(bad && "activity" in bad).toBe(false)
    })

    it("activity pushes are written on their own 20 s debounce, not the 300 ms one", () => {
        vi.useFakeTimers()
        try {
            useStore.getState().flush()
            save.mockClear()
            const written = (): number | undefined =>
                (save.mock.calls.at(-1)?.[0] as { boardTasks: BoardTask[] } | undefined)?.boardTasks[0].activity?.edits
            // Main pushes every 2 s while an agent works.
            for (let i = 0; i < 9; i++) {
                useStore.getState().applyActivity("c1", { ...SUMMARY, edits: i })
                vi.advanceTimersByTime(2000)
            }
            expect(save).not.toHaveBeenCalled() // 18 s in: nothing written yet
            vi.advanceTimersByTime(2000)
            expect(save).toHaveBeenCalledTimes(1)
            expect(written()).toBe(8)
            // Another minute of pushes: one write per 20 s, not one per push.
            for (let i = 0; i < 30; i++) {
                useStore.getState().applyActivity("c1", { ...SUMMARY, edits: 100 + i })
                vi.advanceTimersByTime(2000)
            }
            expect(save).toHaveBeenCalledTimes(4)

            // A user edit keeps its 300 ms debounce, and its write carries the
            // pending activity, so the activity timer does not write again.
            save.mockClear()
            useStore.getState().applyActivity("c1", { ...SUMMARY, edits: 500 })
            useStore.getState().setBoardPref("p1", "autoStart", true)
            vi.advanceTimersByTime(300)
            expect(save).toHaveBeenCalledTimes(1)
            expect(written()).toBe(500)
            vi.advanceTimersByTime(30_000)
            expect(save).toHaveBeenCalledTimes(1)

            // Quit flushes a pending activity write at once.
            useStore.getState().applyActivity("c1", { ...SUMMARY, edits: 600 })
            useStore.getState().flush()
            expect(save).toHaveBeenCalledTimes(2)
            expect(written()).toBe(600)
            vi.advanceTimersByTime(30_000)
            expect(save).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
    })

    it("restoreBoardPrefs ignores a __proto__ key and non-object input", () => {
        expect(restoreBoardPrefs(null)).toEqual({})
        expect(restoreBoardPrefs([1])).toEqual({})
        const r = restoreBoardPrefs(JSON.parse('{"__proto__":{"autoStart":true}}'))
        expect(Object.keys(r)).toEqual([])
        expect(Object.getPrototypeOf(r)).toBe(Object.prototype)
    })
})

describe("watch sync", () => {
    it("watch list sent once per change, includes worktree cwd", () => {
        const doing = card({ column: "doing", termId: "t1", dispatchedAt: 50, agentId: "claude", worktree: "/repo-wt" })
        useStore.setState({ boardTasks: [doing] })
        expect(watch).toHaveBeenCalledTimes(1)
        expect(watch).toHaveBeenLastCalledWith([{ cardId: "c1", termId: "t1", cwd: "/repo-wt", dispatchedAt: 50, doing: true }])

        // A new array with the same watch set (an activity push) sends nothing.
        useStore.getState().applyActivity("c1", SUMMARY)
        expect(watch).toHaveBeenCalledTimes(1)

        // A non-Claude card is never watched, so adding one changes nothing either.
        useStore.setState((s) => ({
            boardTasks: [...s.boardTasks, card({ id: "c2", column: "doing", termId: "t2", dispatchedAt: 60, agentId: "codex" })]
        }))
        expect(watch).toHaveBeenCalledTimes(1)

        // Out of Doing with its pane closed: dropped.
        useStore.setState((s) => ({ boardTasks: s.boardTasks.map((t) => (t.id === "c1" ? { ...t, column: "review" as const } : t)) }))
        expect(watch).toHaveBeenCalledTimes(2)
        expect(watch).toHaveBeenLastCalledWith([])

        // Out of Doing but its pane still open: watched again, project path when no worktree.
        useStore.setState((s) => ({
            termAgents: { t1: "claude" },
            boardTasks: s.boardTasks.map((t) => (t.id === "c1" ? { ...t, worktree: undefined } : t))
        }))
        expect(watch).toHaveBeenCalledTimes(3)
        expect(watch).toHaveBeenLastCalledWith([{ cardId: "c1", termId: "t1", cwd: "/repo", dispatchedAt: 50, doing: false }])
    })

    it("boardWatchList takes the agent from the live pane when the card has none, and skips undispatched cards", () => {
        const agents = [preset("claude-yolo", "claude --dangerously-skip-permissions"), preset("gem", "gemini")]
        const projects = [{ id: "p1", path: "/repo" }]
        const list = boardWatchList(
            [
                card({ id: "a", column: "doing", termId: "ta", dispatchedAt: 1 }),
                card({ id: "b", column: "doing", termId: "tb", dispatchedAt: 1 }),
                card({ id: "c", column: "doing", termId: "tc" }),
                card({ id: "d", column: "doing", termId: "td", dispatchedAt: 1, agentId: "claude-yolo", projectId: "gone" })
            ],
            { ta: "claude-yolo", tb: "gem" },
            projects,
            agents
        )
        expect(list.map((e) => e.cardId)).toEqual(["a"])
    })

    it("isClaudeCommand matches the program word only", () => {
        expect(isClaudeCommand("claude")).toBe(true)
        expect(isClaudeCommand("  Claude --continue")).toBe(true)
        expect(isClaudeCommand("C:\\tools\\claude.exe")).toBe(true)
        expect(isClaudeCommand("codex")).toBe(false)
        expect(isClaudeCommand("claude-code-wrapper")).toBe(false)
        expect(isClaudeCommand("")).toBe(false)
    })
})

describe("dispatchBoardTask result", () => {
    it("dispatchBoardTask resolves false on worktree failure and missing preset", async () => {
        worktreeAdd.mockResolvedValue({ ok: false, error: "not a repo" })
        const p = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(true)
        await expect(p).resolves.toBe(false)
        expect(colOf("c1")).toBe("todo")

        useSettings.setState({ agents: [{ ...preset("sh", "bash"), runMode: "normal" }], defaultAgentId: "" })
        await expect(useStore.getState().dispatchBoardTask("c1", { worktree: false })).resolves.toBe(false)
        await expect(useStore.getState().dispatchBoardTask("missing", { worktree: false })).resolves.toBe(false)
    })
})

// Exploit tests from the 2026-12-16 security review.
describe("one card, one agent", () => {
    /** A worktreeAdd that hangs until released: the seconds `git worktree add` takes. */
    function slowWorktree(): () => void {
        let release: () => void = () => undefined
        worktreeAdd.mockImplementation(
            () =>
                new Promise((res) => {
                    release = () => res({ ok: false, error: "released" })
                })
        )
        return () => release()
    }

    /**
     * Give a second dispatch time to reach its confirm; if it does, the user says
     * yes (the attack: they think it is the same prompt). Then let git finish.
     */
    async function yesToAnySecondConfirm(release: () => void): Promise<void> {
        await new Promise((r) => setTimeout(r, 50))
        const asked = useConfirm.getState().current !== null
        if (asked) {
            useConfirm.getState().answer(true)
            // Proof of the hole, not only of the prompt: a second git worktree.
            await vi.waitFor(() => expect(worktreeAdd).toHaveBeenCalledTimes(2))
        }
        release() // the first git call
        release() // a second one, if the second confirm got that far
        expect(asked).toBe(false)
    }

    it("a drop into Doing while the card's own Dispatch is past its confirm does not start a second agent", async () => {
        useStore.getState().setBoardPref("p1", "autoStart", true)
        useStore.getState().setBoardPref("p1", "worktree", true)
        const release = slowWorktree()
        const manual = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(true)
        await vi.waitFor(() => expect(worktreeAdd).toHaveBeenCalledTimes(1))
        // The card is still in Todo and undispatched while git works: the user
        // drags it to Doing. That used to open a second confirm and, on yes,
        // create a second worktree and a second agent for the same card.
        const drop = useStore.getState().moveOrStart("c1", "doing")
        await yesToAnySecondConfirm(release)
        await manual
        await drop
        expect(worktreeAdd).toHaveBeenCalledTimes(1)
    })

    it("a second Dispatch on the same card while the first is in flight is refused without a confirm", async () => {
        const release = slowWorktree()
        const first = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        useConfirm.getState().answer(true)
        await vi.waitFor(() => expect(worktreeAdd).toHaveBeenCalledTimes(1))
        const second = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await yesToAnySecondConfirm(release)
        await expect(second).resolves.toBe(false)
        await first
        expect(worktreeAdd).toHaveBeenCalledTimes(1)
    })

    it("a card's Dispatch shows as starting once its confirm is answered, and clears after", async () => {
        const release = slowWorktree()
        const p = useStore.getState().dispatchBoardTask("c1", { worktree: true })
        await vi.waitFor(() => expect(useConfirm.getState().current).not.toBeNull())
        expect(useStore.getState().startingCards.c1).toBeUndefined()
        useConfirm.getState().answer(true)
        await vi.waitFor(() => expect(worktreeAdd).toHaveBeenCalledTimes(1))
        expect(useStore.getState().startingCards.c1).toBe(true)
        release()
        await p
        expect(useStore.getState().startingCards.c1).toBeUndefined()
    })
})

describe("watch list from a damaged workspace", () => {
    it("a card with a non-number dispatchedAt or non-string termId is left out, not sent to poison the whole list", () => {
        // main's parseWatchList refuses a list with one bad entry whole, so one
        // damaged card used to switch activity off for every card on every board.
        const tasks = [
            card({ id: "good", column: "doing", termId: "t1", dispatchedAt: 5, agentId: "claude" }),
            card({ id: "bad1", column: "doing", termId: "t2", dispatchedAt: "5" as unknown as number, agentId: "claude" }),
            card({ id: "bad2", column: "doing", termId: 7 as unknown as string, dispatchedAt: 5, agentId: "claude" }),
            card({ id: "bad3", column: "doing", termId: "t3", dispatchedAt: 5, agentId: "claude", worktree: 9 as unknown as string })
        ]
        const list = boardWatchList(tasks, {}, [{ id: "p1", path: "/repo" }], [preset("claude", "claude")])
        expect(list.map((e) => e.cardId)).toEqual(["good"])
    })
})
