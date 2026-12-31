import { describe, it, expect } from "vitest"
import { COLUMNS, boardPrefsSummary, emptyColumnHint, tasksByColumn, parseChecklist, cleanCardTitle, reinsertTask, type BoardTask } from "../src/renderer/src/board"

function task(over: Partial<BoardTask>): BoardTask {
    return { id: "t", projectId: "p", title: "x", column: "todo", createdAt: 0, ...over }
}

describe("COLUMNS", () => {
    it("is the four columns in order", () => {
        expect(COLUMNS).toEqual(["todo", "doing", "review", "done"])
    })
})

describe("tasksByColumn", () => {
    it("filters to the project and groups by column, preserving order", () => {
        const g = tasksByColumn(
            [
                task({ id: "a", projectId: "p1", column: "todo" }),
                task({ id: "b", projectId: "p2", column: "todo" }),
                task({ id: "c", projectId: "p1", column: "doing" }),
                task({ id: "d", projectId: "p1", column: "todo" })
            ],
            "p1"
        )
        expect(g.todo.map((t) => t.id)).toEqual(["a", "d"])
        expect(g.doing.map((t) => t.id)).toEqual(["c"])
        expect(g.review).toEqual([])
        expect(g.done).toEqual([])
    })
})

describe("parseChecklist", () => {
    it("splits lines and strips bullet / numbering / checkbox markers", () => {
        expect(parseChecklist("- one\n* two\n1. three\n[ ] four\n[x] five")).toEqual([
            "one",
            "two",
            "three",
            "four",
            "five"
        ])
    })
    it("skips blank lines and trims", () => {
        expect(parseChecklist("  a  \n\n   \n b ")).toEqual(["a", "b"])
    })
})

describe("cleanCardTitle", () => {
    it("collapses to one trimmed line", () => {
        expect(cleanCardTitle("  fix   the\nlogin  ")).toBe("fix the login")
    })
    it("is null for a blank entry, so the old title stays", () => {
        expect(cleanCardTitle("   \n ")).toBeNull()
    })
})

describe("reinsertTask", () => {
    const a = { id: "a" }
    const b = { id: "b" }
    const c = { id: "c" }
    it("puts the card back at its old index", () => {
        expect(reinsertTask([a, c], b, 1)).toEqual([a, b, c])
    })
    it("clamps an index past the end", () => {
        expect(reinsertTask([a], b, 9)).toEqual([a, b])
    })
    it("does not duplicate a card already present", () => {
        const list = [a, b]
        expect(reinsertTask(list, b, 0)).toBe(list)
    })
})

describe("board prefs summary + empty column hints", () => {
    it("names both switches' state", () => {
        expect(boardPrefsSummary({ autoStart: false, worktree: false })).toBe("Doing starts nothing · shared checkout")
        expect(boardPrefsSummary({ autoStart: true, worktree: true })).toBe("Doing starts an agent · own worktree")
    })
    it("says it as a sentence on an empty board, where the terse form defined nothing", () => {
        expect(boardPrefsSummary({ autoStart: false, worktree: false }, false, true)).toBe(
            "Dragging a card to Doing does not start an agent. Open Dispatch settings to change that."
        )
        // On but no preset: the fix is a preset, and the card stays in Todo.
        expect(boardPrefsSummary({ autoStart: true, worktree: false }, true, true)).toBe(
            "Add an AI agent preset in Settings first; until then a card dropped in Doing stays in Todo."
        )
        expect(boardPrefsSummary({ autoStart: true, worktree: true }, false, true)).toBe(
            "Dragging a card to Doing starts an agent on it, in its own git worktree."
        )
        expect(boardPrefsSummary({ autoStart: false, worktree: false }, false, true)).not.toMatch(/shared checkout/)
    })
    it("Doing's hint follows auto-start; Todo has its own input", () => {
        expect(emptyColumnHint("doing", true)).toMatch(/start an agent/)
        expect(emptyColumnHint("doing", false)).not.toMatch(/agent/)
        expect(emptyColumnHint("todo", true)).toBeNull()
        expect(emptyColumnHint("review", false)).toBeTruthy()
    })
})

describe("board copy with auto-start on but no AI preset", () => {
    it("never promises an agent the drop would refuse", () => {
        expect(boardPrefsSummary({ autoStart: true, worktree: false }, true)).toMatch(/starts nothing \(no AI agent preset\)/)
        expect(emptyColumnHint("doing", true, true)).not.toMatch(/agent/)
    })
})
