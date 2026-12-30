import { afterEach, describe, it, expect, vi } from "vitest"
import ts from "typescript"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Modal } from "../src/renderer/src/components/Modal"
import { closeLayer, modalOpen, openLayer } from "../src/renderer/src/overlayStack"
import { zoomChordStep } from "../src/renderer/src/zoomKeys"

/**
 * With a window up, the terminal's keys still worked on the page behind it: Ctrl+Shift+W closed a
 * session nobody could see, and Ctrl+Shift+Enter could start a paid agent. Ctrl+Shift+T put a new
 * shell behind the window, which took focus, and a `Modal` then ignored Escape.
 */
const rendered = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[], el: null as unknown }))
vi.mock("react", async (original) => ({
    ...(await original<typeof import("react")>()),
    useRef: (initial: unknown) => ({ current: initial === null ? rendered.el : initial }),
    useEffect: (run: () => void) => void rendered.effects.push(run)
}))

const SRC = join(__dirname, "..", "src", "renderer", "src")
const parse = (file: string): ts.SourceFile =>
    ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

const WINDOWS = ["shortcutsOpen", "paletteOpen", "searchOpen", "reviewOpen", "glossary"] as const
type Up = (typeof WINDOWS)[number] | "dialog"

/** The windows that are on the overlay stack as `aria-modal` dialogs, by their class. */
const DIALOG_CLASS: Partial<Record<Up, string>> = {
    shortcutsOpen: "shortcuts-modal",
    paletteOpen: "palette",
    searchOpen: "search-modal",
    reviewOpen: "review-panel",
    dialog: "settings-modal"
}

/** Press a key in TerminalView's own handler, lifted from the source; returns what it did. */
function press(code: string, up: Up[], extra: Partial<KeyboardEvent> = {}): { did: string[]; taken: boolean } {
    const handlers: string[] = []
    const visit = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && n.name.getText() === "handler" && n.initializer?.getText().includes("KeyW:"))
            handlers.push(n.initializer.getText())
        ts.forEachChild(n, visit)
    }
    visit(parse("components/TerminalView.tsx"))
    expect(handlers).toHaveLength(1)
    const helpers = parse("appWindows.ts").statements.filter((s) => !ts.isImportDeclaration(s)).map((f) => f.getText().replace(/^export /, ""))

    const did: string[] = []
    const note = (what: string) => (): void => void did.push(what)
    const open = Object.fromEntries(WINDOWS.map((w) => [w, up.includes(w)]))
    const state = {
        ...open,
        view: "terminal",
        activeId: "p1",
        newTab: note("new"),
        closeActivePane: note("close"),
        cycleTab: note("cycle"),
        setShortcutsOpen: () => {},
        setPaletteOpen: () => {},
        setSearchOpen: () => {},
        setReviewOpen: () => {}
    }
    const el = (cls: string): Element =>
        ({ getAttribute: () => "true", matches: (s: string) => s.split(", ").includes("." + cls) }) as unknown as Element
    const layers = up.filter((w) => w in DIALOG_CLASS).map((w) => openLayer(() => el(DIALOG_CLASS[w]!)))
    let taken = false
    const e = {
        code, key: code, ctrlKey: true, shiftKey: true, altKey: false, repeat: false,
        getModifierState: () => false,
        preventDefault: () => {},
        stopImmediatePropagation: () => void (taken = true),
        ...extra
    }
    const scope: Record<string, unknown> = {
        useStore: { getState: () => state },
        useGlossary: { getState: () => ({ open: open.glossary, setOpen: () => {} }) },
        modalOpen,
        findOpen: false,
        setFindOpen: note("find"),
        setFindAsk: () => {},
        layerCount: () => layers.length,
        zoomTerminalFont: note("zoom"),
        zoomChordStep,
        splitWithPrimaryAgent: note("agent"),
        launchPrimaryAgent: note("agent"),
        requestSplit: note("split"),
        SHELL: "shell"
    }
    const js = ts.transpile([...helpers, `(${handlers[0]})(e)`].join("\n"), { target: ts.ScriptTarget.ES2022 })
    try {
        new Function("e", ...Object.keys(scope), js)(e, ...Object.values(scope))
    } finally {
        layers.forEach(closeLayer)
    }
    return { did, taken }
}

const KEYS: [string, string, string, Partial<KeyboardEvent>?][] = [
    ["Ctrl+Shift+W", "KeyW", "close"],
    ["Ctrl+Shift+T", "KeyT", "new"],
    ["Ctrl+Shift+Enter", "Enter", "agent"],
    ["Ctrl+Alt+\\", "Backslash", "agent", { shiftKey: false, altKey: true }],
    ["Ctrl+Shift+\\", "Backslash", "split"],
    ["Ctrl+Shift+-", "Minus", "split"],
    ["Ctrl+Shift+]", "BracketRight", "cycle"],
    ["Ctrl+Shift+[", "BracketLeft", "cycle"]
]

describe.each(KEYS)("%s", (_chord, code, does, extra) => {
    it("works with nothing over the terminal", () => {
        expect(press(code, [], extra)).toEqual({ did: [does], taken: true })
    })

    // Still taken: a key let through would reach the window's menu, where some close the app.
    it.each([...WINDOWS, "dialog"] as Up[])("does nothing behind %s", (up) => {
        expect(press(code, [up], extra)).toEqual({ did: [], taken: true })
    })
})

describe("Ctrl+Shift+F in the terminal", () => {
    it("still replaces the windows it is meant to", () => {
        for (const up of WINDOWS) expect(press("KeyF", [up]).did, up).toEqual(["find"])
    })

    it("knows those windows by the class they really have", () => {
        const source = (f: string): string => readFileSync(join(SRC, "components", f), "utf8")
        expect(source("ShortcutsModal.tsx")).toContain(`className="${DIALOG_CLASS.shortcutsOpen}"`)
        expect(source("CommandPalette.tsx")).toContain(`className="${DIALOG_CLASS.paletteOpen}"`)
        expect(source("SearchModal.tsx")).toContain(`className="${DIALOG_CLASS.searchOpen}"`)
        expect(source("ReviewPanel.tsx")).toContain(`className="${DIALOG_CLASS.reviewOpen}"`)
    })

    it("stays out from behind any other dialog", () => {
        expect(press("KeyF", ["dialog"])).toEqual({ did: [], taken: true })
        expect(press("KeyF", ["dialog", "shortcutsOpen"])).toEqual({ did: [], taken: true })
    })

    it("toggles once however long it is held", () => {
        expect(press("KeyF", [], { repeat: true })).toEqual({ did: [], taken: true })
    })
})

describe("Escape closes the top Modal wherever focus is", () => {
    afterEach(() => vi.unstubAllGlobals())

    function escape(focus: "inside" | "behind" | "body", opts: { covered?: boolean; prevented?: boolean; fieldTakesIt?: boolean } = {}): { closed: number; leaked: boolean } {
        const body = {}
        const doc = { activeElement: null as unknown, body }
        const inside = { focus: () => {} }
        const own: ((e: object) => void)[] = []
        const win: { fn: (e: object) => void; capture: boolean }[] = []
        const el = {
            focus: () => {},
            querySelectorAll: () => [],
            contains: (n: unknown) => n === inside || n === el,
            addEventListener: (_t: string, fn: (e: object) => void) => void own.push(fn),
            removeEventListener: () => {}
        }
        vi.stubGlobal("document", doc)
        vi.stubGlobal("HTMLElement", class {})
        vi.stubGlobal("window", {
            addEventListener: (_t: string, fn: (e: object) => void, capture = false) => void win.push({ fn, capture }),
            removeEventListener: () => {}
        })
        rendered.el = el
        rendered.effects = []
        let closed = 0
        renderToStaticMarkup(createElement(Modal, { onClose: () => void closed++, children: null }))
        const undo = rendered.effects.map((run) => run())
        const over = opts.covered ? openLayer() : 0

        doc.activeElement = { inside, behind: { focus: () => {} }, body }[focus]
        // Capture on the window, then the focused element, then the bubble back up to the window.
        let stopped = false
        const stop = (): void => void (stopped = true)
        const e = { key: "Escape", defaultPrevented: !!opts.prevented, preventDefault: () => {}, stopPropagation: stop, stopImmediatePropagation: stop }
        for (const l of win) if (l.capture && !stopped) l.fn(e)
        const leaked = focus === "behind" && !stopped
        if (opts.fieldTakesIt) stop()
        if (focus === "inside" && !stopped) own.forEach((fn) => fn(e))
        for (const l of win) if (!l.capture && !stopped) l.fn(e)
        if (over) closeLayer(over)
        undo.forEach((fn) => fn?.())
        return { closed, leaked }
    }

    it("closes once, with focus inside it or lost", () => {
        expect(escape("inside").closed).toBe(1)
        expect(escape("body").closed).toBe(1)
    })

    it("closes with focus in a terminal behind it, which does not get the key", () => {
        expect(escape("behind")).toEqual({ closed: 1, leaked: false })
    })

    it("lets a field inside it answer first, as the port box does to undo an edit", () => {
        expect(escape("inside", { fieldTakesIt: true }).closed).toBe(0)
    })

    it("leaves the key alone under another layer, or once somebody took it", () => {
        expect(escape("behind", { covered: true }).closed).toBe(0)
        expect(escape("behind", { prevented: true }).closed).toBe(0)
    })
})
