import { describe, it, expect, beforeEach } from "vitest"
import { closedPaneLabel, moveTabTo, neighbourAfterClose, nextTabName, reopenIndex } from "../src/renderer/src/tabStrip"
import { useStore, SHELL } from "../src/renderer/src/store"
import { leaf } from "../src/renderer/src/layout"
import { useToasts } from "../src/renderer/src/toast"
import type { Project } from "../src/preload/index"

describe("tab strip rules (audit2 TERMINAL-1/16)", () => {
    it("activates the neighbour that slid into the closed tab's place, else the one before", () => {
        expect(neighbourAfterClose(["a", "b", "d"], 2)).toBe("d") // closed "c" at 2
        expect(neighbourAfterClose(["a", "b", "c"], 3)).toBe("c") // closed the last
        expect(neighbourAfterClose(["b", "c"], 0)).toBe("b")
        expect(neighbourAfterClose([], 0)).toBeUndefined()
    })

    it("numbers per label, never repeating one and never by tab count", () => {
        expect(nextTabName("shell", [])).toBe("shell 1")
        expect(nextTabName("shell", ["PowerShell 1", "Command Prompt 2", "WSL 4"])).toBe("shell 1")
        expect(nextTabName("shell", ["shell 1", "shell 3", "shell 3x"])).toBe("shell 4")
        expect(nextTabName("npm run dev", ["shell 1"])).toBe("npm run dev 1")
    })

    it("puts a reopened tab back beside its old left neighbour", () => {
        const t = [{ id: "a" }, { id: "b" }]
        expect(reopenIndex(t, "a", 5)).toBe(1)
        expect(reopenIndex(t, null, 5)).toBe(0)
        expect(reopenIndex(t, "gone", 1)).toBe(1)
        expect(reopenIndex(t, undefined, undefined)).toBeUndefined()
    })

    it("moves a tab to an index, clamped", () => {
        const t = [{ id: "a" }, { id: "b" }, { id: "c" }]
        expect(moveTabTo(t, "c", 0).map((x) => x.id)).toEqual(["c", "a", "b"])
        expect(moveTabTo(t, "a", 99).map((x) => x.id)).toEqual(["b", "c", "a"])
        expect(moveTabTo(t, "zz", 0)).toEqual(t)
    })
})

const P: Project = { id: "p1", name: "proj", path: "D:/proj", addedAt: 0 }

function stub(): void {
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            pty: {
                onData: () => () => undefined,
                onExit: () => () => undefined,
                kill: () => undefined,
                create: () => undefined,
                input: () => undefined,
                resize: () => undefined
            },
            attention: { onDeclared: () => () => undefined },
            triggers: { onFired: () => () => undefined },
            projects: { setActive: () => undefined },
            workspace: { save: () => undefined },
            settings: { save: () => undefined },
            ledger: { append: () => undefined },
            rec: { stop: async () => null }
        }
    }
}

describe("closing and undoing tabs in the store", () => {
    beforeEach(() => {
        stub()
        useToasts.setState({ toasts: [] } as never)
        const tabs = ["t1", "t2", "t3", "t4"].map((id, i) => ({ id, name: `shell ${i + 1}`, root: leaf(`P${i + 1}`) }))
        useStore.setState({
            projects: [P],
            activeId: P.id,
            tabsByProject: { [P.id]: tabs },
            activeTabByProject: { [P.id]: "t3" },
            activePaneByProject: { [P.id]: "P3" },
            termAgents: { P1: SHELL, P2: SHELL, P3: SHELL, P4: SHELL },
            termNames: {},
            termCwd: {},
            termShells: {},
            termInit: {},
            closedSessions: []
        })
    })

    it("Ctrl+Shift+W on the 3rd of 4 tabs activates the 4th, not the 1st", () => {
        useStore.getState().closeActivePane()
        expect(useStore.getState().activeTabByProject[P.id]).toBe("t4")
        useStore.getState().closeActivePane()
        expect(useStore.getState().activeTabByProject[P.id]).toBe("t2")
    })

    // audit2 QA bug B: closing an inactive tab's x named the ACTIVE tab.
    it("closing an inactive tab names that tab in the toast, not the active one", () => {
        useStore.getState().closePane("P1") // t3 / shell 3 is active
        const toasts = (useToasts.getState() as unknown as { toasts: { text: string }[] }).toasts
        expect(toasts.map((t) => t.text)).toEqual(["Closed shell 1"])
    })

    it("each Undo reopens the session its toast named, with its own name, in its own place", () => {
        useStore.getState().closePane("P3") // "Closed shell 3"
        useStore.getState().closePane("P1") // "Closed shell 1"
        const toasts = (useToasts.getState() as unknown as { toasts: { text: string; onAction?: () => void }[] }).toasts
        const older = toasts.find((t) => t.text === "Closed shell 3")
        expect(older).toBeDefined()
        older!.onAction!()
        const names = useStore.getState().tabsByProject[P.id].map((t) => t.name)
        expect(names).toEqual(["shell 2", "shell 3", "shell 4"])
        // The newer close is still undoable, and still means shell 1.
        expect(useStore.getState().closedSessions.map((c) => c.termId)).toEqual(["P1"])
    })
})

describe("closedPaneLabel", () => {
    const tabs = [
        { name: "shell 1", leaves: ["A"] },
        { name: "split", leaves: ["B", "C"] }
    ]
    it("prefers the pane's own name", () => {
        expect(closedPaneLabel("B", { B: "dev server" }, tabs)).toBe("dev server")
    })
    it("else names the tab that holds the pane, wherever the active tab is", () => {
        expect(closedPaneLabel("C", {}, tabs)).toBe("split")
        expect(closedPaneLabel("A", {}, tabs)).toBe("shell 1")
    })
    it("else says session", () => {
        expect(closedPaneLabel("Z", {}, tabs)).toBe("session")
    })
})
