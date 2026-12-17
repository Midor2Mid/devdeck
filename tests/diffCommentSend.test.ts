import { stubApi } from "./helpers/stubApi"
import { describe, it, expect, beforeAll, beforeEach } from "vitest"
import { useStore, SHELL } from "../src/renderer/src/store"
import { useCommentQueue } from "../src/renderer/src/diffCommentQueue"
import { leaf } from "../src/renderer/src/layout"
import { clearExit } from "../src/renderer/src/termExit"
import { paneRegistry, type PaneHandle } from "../src/renderer/src/paneRegistry"
import type { DiffComment } from "../src/renderer/src/diffComments"

// The store half of "Send to agent" in Changes: which pane gets the bytes, that
// nothing is typed when the target is gone, and the Review -> Doing move.

const CWD = "/repo"
const WT = "/repo/.worktrees/fix"
const inputs: { id: string; data: string }[] = []
let ptyExit: (e: { id: string; exitCode: number }) => void = () => undefined

function installStub(): void {
    stubApi({
        pty: {
            onData: (): (() => void) => (): void => undefined,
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
            onFact: (): (() => void) => (): void => undefined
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
        ledger: { append: (): void => undefined, read: async (): Promise<unknown[]> => [] },
        git: {
            changes: async () => [],
            status: async () => ({ changes: 0 })
        }
    })
}

const comment = (over: Partial<DiffComment> = {}): DiffComment => ({
    id: "c1",
    path: "src/a.ts",
    fromRow: 5,
    toRow: 5,
    where: "11",
    quoted: ["+const b = 3"],
    text: "Why 3?",
    ...over
})

function seed(): void {
    useStore.setState({
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: CWD, addedAt: 0 }],
        termAgents: { "t-a": "claude", "t-b": "codex", "t-wt": "claude", "t-sh": SHELL },
        termCwd: { "t-a": CWD, "t-b": CWD, "t-wt": WT, "t-sh": CWD },
        tabsByProject: {
            p1: [
                { id: "tab1", name: "claude 1", root: leaf("t-a") },
                { id: "tab2", name: "codex 1", root: leaf("t-b") },
                { id: "tab3", name: "task fix", root: leaf("t-wt") },
                { id: "tab4", name: "shell", root: leaf("t-sh") }
            ]
        },
        activity: [],
        paneHold: {},
        boardTasks: [
            { id: "k1", projectId: "p1", title: "Fix it", column: "review", termId: "t-wt", worktree: WT, createdAt: 0 }
        ]
    })
    useCommentQueue.setState({ byDir: {} })
    // Every pane here has a running process unless a test says otherwise.
    for (const id of ["t-a", "t-b", "t-wt", "t-sh"]) useStore.getState().noteSpawnAttempt(id)
}

describe("sendDiffComments", () => {
    beforeAll(async () => {
        installStub()
        await useStore.getState().init()
    })

    beforeEach(() => {
        inputs.length = 0
        seed()
    })

    it("lists only agent panes, never a shell", () => {
        const ids = useStore.getState().diffCommentPanes().map((p) => p.termId)
        expect(ids.sort()).toEqual(["t-a", "t-b", "t-wt"])
    })

    it("sends nothing with an empty queue", () => {
        expect(useStore.getState().sendDiffComments(WT)).toEqual({ ok: false, reason: "empty" })
        expect(inputs).toHaveLength(0)
    })

    it("sends one message to the worktree's card pane, clears the queue and moves the card back to Doing", () => {
        useCommentQueue.getState().add(WT, comment())
        useCommentQueue.getState().add(WT, comment({ id: "c2", where: "12", text: "and this" }))
        const res = useStore.getState().sendDiffComments(WT)
        expect(res).toMatchObject({ ok: true, reopened: true })
        expect(inputs).toHaveLength(1)
        expect(inputs[0].id).toBe("t-wt")
        // No mounted pane here, so bracketed paste is unknown: the one-line form.
        expect(inputs[0].data).toContain("src/a.ts:11 — Why 3? | src/a.ts:12 — and this")
        expect(useCommentQueue.getState().byDir).toEqual({})
        expect(useStore.getState().boardTasks.find((t) => t.id === "k1")?.column).toBe("doing")
    })

    it("asks for a pick when two agents share the folder, and sends to the picked one", () => {
        useCommentQueue.getState().add(CWD, comment())
        expect(useStore.getState().sendDiffComments(CWD)).toEqual({ ok: false, reason: "pick" })
        expect(inputs).toHaveLength(0)
        const res = useStore.getState().sendDiffComments(CWD, "t-b")
        expect(res).toMatchObject({ ok: true, reopened: false })
        expect(inputs.map((i) => i.id)).toEqual(["t-b"])
    })

    it("sends nothing and keeps the queue when the picked pane has closed", () => {
        useCommentQueue.getState().add(CWD, comment())
        useStore.setState({ termAgents: { "t-a": "claude", "t-b": "codex" } })
        expect(useStore.getState().sendDiffComments(CWD, "t-gone")).toEqual({ ok: false, reason: "gone" })
        expect(inputs).toHaveLength(0)
        expect(useCommentQueue.getState().byDir["/repo"]).toHaveLength(1)
    })

    it("sends nothing when no agent pane works in the folder", () => {
        useCommentQueue.getState().add(WT, comment())
        useStore.setState({ termAgents: { "t-a": "claude" } })
        expect(useStore.getState().sendDiffComments(WT)).toEqual({ ok: false, reason: "none" })
        expect(inputs).toHaveLength(0)
        expect(useStore.getState().boardTasks[0].column).toBe("review")
    })

    it("does not send to, clear for, or move the card of a pane held for resume", () => {
        // The restart case: the card's pane is back on the grid with no pty.
        useStore.setState({ paneHold: { "t-wt": "resume" } })
        useCommentQueue.getState().add(WT, comment())
        expect(useStore.getState().sendDiffComments(WT)).toEqual({ ok: false, reason: "idle" })
        expect(inputs).toHaveLength(0)
        expect(useCommentQueue.getState().byDir["/repo/.worktrees/fix"]).toHaveLength(1)
        expect(useStore.getState().boardTasks[0].column).toBe("review")
    })

    it("does not send to a pane whose process has exited", () => {
        ptyExit({ id: "t-wt", exitCode: 0 })
        useCommentQueue.getState().add(WT, comment())
        const res = useStore.getState().sendDiffComments(WT)
        expect(res.ok).toBe(false)
        expect(inputs).toHaveLength(0)
        expect(useStore.getState().boardTasks[0].column).toBe("review")
        clearExit("t-wt")
    })

    it("refuses a stale pick even when exactly one pane is left", () => {
        useCommentQueue.getState().add(CWD, comment())
        useStore.setState({ termAgents: { "t-a": "claude", "t-wt": "claude", "t-sh": SHELL } })
        expect(useStore.getState().sendDiffComments(CWD, "t-b")).toEqual({ ok: false, reason: "gone" })
        expect(inputs).toHaveLength(0)
    })

    it("bracketed-pastes the full message when the mounted pane turned paste on", () => {
        paneRegistry.set("t-wt", { term: { modes: { bracketedPasteMode: true } } } as unknown as PaneHandle)
        try {
            useCommentQueue.getState().add(WT, comment())
            expect(useStore.getState().sendDiffComments(WT).ok).toBe(true)
            expect(inputs[0].data.startsWith("\x1b[200~")).toBe(true)
            expect(inputs[0].data).toContain("src/a.ts:11 — Why 3?\n    > +const b = 3")
        } finally {
            paneRegistry.delete("t-wt")
        }
    })

    it("leaves a card that is not in Review where it is", () => {
        useStore.setState({
            boardTasks: [{ id: "k1", projectId: "p1", title: "x", column: "done", termId: "t-wt", worktree: WT, createdAt: 0 }]
        })
        useCommentQueue.getState().add(WT, comment())
        expect(useStore.getState().sendDiffComments(WT)).toMatchObject({ ok: true, reopened: false })
        expect(useStore.getState().boardTasks[0].column).toBe("done")
    })
})

describe("the comment queue", () => {
    it("keys by directory loosely and edits/removes in place", () => {
        useCommentQueue.setState({ byDir: {} })
        const q = useCommentQueue.getState()
        q.add("C:\\Repo\\", comment())
        q.add("c:/repo", comment({ id: "c2" }))
        expect(useCommentQueue.getState().byDir["c:/repo"]).toHaveLength(2)
        q.update("C:/repo", "c1", "changed")
        expect(useCommentQueue.getState().byDir["c:/repo"][0].text).toBe("changed")
        q.remove("C:/repo", "c1")
        q.remove("C:/repo", "c2")
        expect(useCommentQueue.getState().byDir).toEqual({})
    })
})
