import { describe, it, expect, beforeEach } from "vitest"
import {
    ctrlZReachesUndo,
    reinsertAt,
    removeAt,
    removedLabel,
    removeStepWithUndo,
    removeWithUndo,
    scopedUpdate,
    REMOVAL_UNDO_MS
} from "../src/renderer/src/listUndo"
import { runLatestUndo, undoToast, useToasts } from "../src/renderer/src/toast"

describe("removeAt / reinsertAt", () => {
    it("takes item i out and hands it back", () => {
        expect(removeAt(["a", "b", "c"], 1)).toEqual({ next: ["a", "c"], removed: "b" })
    })
    it("restores at the same index", () => {
        expect(reinsertAt(["a", "c"], "b", 1)).toEqual(["a", "b", "c"])
    })
    it("clamps an index the list has since outgrown", () => {
        expect(reinsertAt(["a"], "z", 5)).toEqual(["a", "z"])
        expect(reinsertAt([], "z", 2)).toEqual(["z"])
    })
})

describe("removeWithUndo", () => {
    let list: string[]
    const update = (fn: (l: string[]) => string[]): void => {
        list = fn(list)
    }
    beforeEach(() => {
        list = ["one", "two", "three"]
        useToasts.setState({ toasts: [] })
    })

    it("removes at once and offers Undo naming what went", () => {
        removeWithUndo(list, update, 1, removedLabel("pipeline", "two"))
        expect(list).toEqual(["one", "three"])
        const t = useToasts.getState().toasts[0]
        expect(t.text).toBe('Removed pipeline "two"')
        expect(t.actionLabel).toBe("Undo")
    })

    it("Undo restores into the list as it is now, keeping later edits", () => {
        removeWithUndo(list, update, 1, "x")
        list = [...list, "four"]
        useToasts.getState().toasts[0].onAction!()
        expect(list).toEqual(["one", "two", "three", "four"])
    })

    it("a second Undo does not duplicate the row", () => {
        removeWithUndo(list, update, 0, "x")
        const undo = useToasts.getState().toasts[0].onAction!
        undo()
        undo()
        expect(list).toEqual(["one", "two", "three"])
    })

    it("an index past the end removes nothing and shows no toast", () => {
        removeWithUndo(list, update, 9, "x")
        expect(list).toEqual(["one", "two", "three"])
        expect(useToasts.getState().toasts).toHaveLength(0)
    })
})

describe("removeStepWithUndo", () => {
    type Pipe = { id: string; steps: string[] }
    let pipes: Pipe[]
    const get = (): Pipe[] => pipes
    const set = (l: Pipe[]): void => {
        pipes = l
    }
    beforeEach(() => {
        pipes = [
            { id: "a", steps: ["s1", "s2"] },
            { id: "b", steps: ["t1"] }
        ]
        useToasts.setState({ toasts: [] })
    })

    it("Undo lands in the pipeline the step came from, even after a reorder", () => {
        removeStepWithUndo(get, set, "a", 0, "step")
        pipes = [pipes[1], pipes[0]]
        useToasts.getState().toasts[0].onAction!()
        expect(pipes).toEqual([
            { id: "b", steps: ["t1"] },
            { id: "a", steps: ["s1", "s2"] }
        ])
    })

    it("Undo after the pipeline was deleted restores nothing and says so", () => {
        removeStepWithUndo(get, set, "a", 1, "step")
        pipes = pipes.filter((p) => p.id !== "a")
        const t = useToasts.getState().toasts[0]
        t.onAction!()
        expect(pipes).toEqual([{ id: "b", steps: ["t1"] }])
        const texts = useToasts.getState().toasts.map((x) => x.text)
        expect(texts).toContain("Can't undo: the pipeline was removed")
    })
})

describe("scopedUpdate (MCP list follows the project path)", () => {
    beforeEach(() => useToasts.setState({ toasts: [] }))

    it("Undo after the scope changed is a no-op that says so", () => {
        let scope = "D:/proj-a"
        let servers = ["fs", "git"]
        const set = (fn: (l: string[]) => string[]): void => {
            servers = fn(servers)
        }
        removeWithUndo(servers, scopedUpdate(() => scope, set), 0, "MCP server", "the MCP list it came from is no longer open")
        expect(servers).toEqual(["git"])
        scope = "D:/proj-b"
        servers = ["other"] // the list reloaded for project b
        useToasts.getState().toasts[0].onAction!()
        expect(servers).toEqual(["other"])
        expect(useToasts.getState().toasts.map((x) => x.text)).toContain(
            "Can't undo: the MCP list it came from is no longer open"
        )
    })

    it("Undo in the same scope restores", () => {
        const scope = "D:/proj-a"
        let servers = ["fs", "git"]
        const set = (fn: (l: string[]) => string[]): void => {
            servers = fn(servers)
        }
        removeWithUndo(servers, scopedUpdate(() => scope, set), 0, "MCP server")
        useToasts.getState().toasts[0].onAction!()
        expect(servers).toEqual(["fs", "git"])
    })
})

describe("Ctrl+Z reach", () => {
    beforeEach(() => useToasts.setState({ toasts: [] }))
    const key = { key: "z", ctrlKey: true, shiftKey: false, altKey: false }

    it("removal toasts last longer and answer Ctrl+Z; other undo toasts do not", () => {
        let list = ["a", "b"]
        removeWithUndo(list, (fn) => void (list = fn(list)), 0, "x")
        expect(useToasts.getState().toasts[0]).toMatchObject({ ttl: REMOVAL_UNDO_MS, ctrlZ: true })
        let reopened = false
        undoToast("Closed pane", () => (reopened = true))
        expect(runLatestUndo()).toBe(true) // the removal, not the newer pane toast
        expect(list).toEqual(["a", "b"])
        expect(reopened).toBe(false)
        expect(useToasts.getState().toasts.map((t) => t.text)).toEqual(["Closed pane"])
        expect(runLatestUndo()).toBe(false)
    })

    it("leaves a text field's own Ctrl+Z alone", () => {
        expect(ctrlZReachesUndo(key, { tagName: "INPUT", type: "text" })).toBe(false)
        expect(ctrlZReachesUndo(key, { tagName: "TEXTAREA" })).toBe(false)
        expect(ctrlZReachesUndo(key, { tagName: "DIV", isContentEditable: true })).toBe(false)
        expect(ctrlZReachesUndo(key, { tagName: "INPUT", type: "checkbox" })).toBe(true)
        expect(ctrlZReachesUndo(key, { tagName: "BUTTON" })).toBe(true)
        expect(ctrlZReachesUndo({ ...key, shiftKey: true }, { tagName: "BUTTON" })).toBe(false)
        expect(ctrlZReachesUndo({ ...key, key: "y" }, { tagName: "BUTTON" })).toBe(false)
    })
})

describe("removedLabel", () => {
    it("quotes a name, falls back to the kind, and shortens long names", () => {
        expect(removedLabel("snippet", "fix")).toBe('snippet "fix"')
        expect(removedLabel("snippet", "  ")).toBe("snippet")
        expect(removedLabel("step", "x".repeat(50))).toBe(`step "${"x".repeat(40)}…"`)
    })
})
