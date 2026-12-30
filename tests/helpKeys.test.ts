import { afterEach, describe, it, expect, vi } from "vitest"
import ts from "typescript"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { GlossaryLayer, useGlossary } from "../src/renderer/src/components/GlossaryModal"
import { ReviewPanel } from "../src/renderer/src/components/ReviewPanel"
import { ShortcutsModal } from "../src/renderer/src/components/ShortcutsModal"
import { modalOpen } from "../src/renderer/src/overlayStack"

/** Effects collected from a render, and the element its refs point at (see "takes the typing"). */
const rendered = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[], el: null as unknown }))
vi.mock("react", async (original) => ({
    ...(await original<typeof import("react")>()),
    useRef: (initial: unknown) => ({ current: initial === null ? rendered.el : initial }),
    useEffect: (run: () => void) => void rendered.effects.push(run)
}))

/**
 * F1 over the glossary opened the shortcuts BEHIND it: both windows share one z-index and the
 * glossary is mounted later, so it is always painted on top. The next Escape then closed the
 * shortcuts, the window nobody could see. The palette, search and review are mounted before both,
 * so their keys opened them behind either help window, with the typing going into the hidden box.
 * Those three did the same to each other, and Escape could then not close the one left behind.
 *
 * App's key handler lives inside an effect, so this lifts the branches for these keys out of the
 * source and runs them against two stand-in stores.
 */
const SRC = join(__dirname, "..", "src", "renderer", "src")
const APP = join(SRC, "App.tsx")

const parse = (file: string): ts.SourceFile =>
    ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The helpers App and the terminal share, as plain functions that see the stand-in stores. */
const helpers = (): string[] =>
    parse(join(SRC, "appWindows.ts"))
        .statements.filter((s) => !ts.isImportDeclaration(s))
        .map((f) => f.getText().replace(/^export /, ""))

/** The conditions of the branches under test, as App.tsx writes them. */
const BRANCHES = [/\be\.key === "F1"/, /shiftKey && e\.code === "Key[PFR]"/, /!e\.shiftKey && e\.key\.toLowerCase\(\) === "k"/]

function handler(): string {
    const found: string[] = []
    const visit = (n: ts.Node): void => {
        if (ts.isIfStatement(n) && BRANCHES.some((b) => b.test(n.expression.getText()))) {
            found.push(n.getText())
            return
        }
        ts.forEachChild(n, visit)
    }
    visit(parse(APP))
    expect(found, "App.tsx should answer F1, Shift+F1, Ctrl+Shift+P/F/R and Ctrl+K").toHaveLength(6)
    return ts.transpile([...helpers(), ...found].join("\n"), { target: ts.ScriptTarget.ES2022 })
}

type Window = "shortcuts" | "glossary" | "palette" | "search" | "review"
type Open = Record<Window, boolean>

const F1 = { code: "F1", key: "F1" }
const SHIFT_F1 = { ...F1, shiftKey: true }

/** The two stores the key handlers read, over one record of what is open. */
function stores(now: Open): { useStore: object; useGlossary: object } {
    const set = (w: Window) => (v: boolean) => void (now[w] = v)
    const useStore = {
        getState: () => ({
            view: "mission",
            shortcutsOpen: now.shortcuts,
            setShortcutsOpen: set("shortcuts"),
            paletteOpen: now.palette,
            setPaletteOpen: set("palette"),
            searchOpen: now.search,
            setSearchOpen: set("search"),
            reviewOpen: now.review,
            setReviewOpen: set("review")
        })
    }
    return { useStore, useGlossary: { getState: () => ({ open: now.glossary, setOpen: set("glossary") }) } }
}

function press(open: Open, keys: Partial<KeyboardEvent>): Open {
    const now = { ...open }
    const { useStore, useGlossary } = stores(now)
    const e = { shiftKey: false, preventDefault: () => {}, stopPropagation: () => {}, ...keys }
    new Function("e", "mod", "useStore", "useGlossary", "modalOpen", handler())(e, !!keys.ctrlKey, useStore, useGlossary, modalOpen)
    return now
}

const only = (...up: Window[]): Open => ({
    shortcuts: up.includes("shortcuts"),
    glossary: up.includes("glossary"),
    palette: up.includes("palette"),
    search: up.includes("search"),
    review: up.includes("review")
})
const none = only()
const shortcuts = only("shortcuts")
const glossary = only("glossary")
const both = only("shortcuts", "glossary")

describe("F1 always shows the shortcuts, never hides them behind the glossary", () => {
    it("opens and closes them with no glossary up", () => {
        expect(press(none, F1)).toEqual(shortcuts)
        expect(press(shortcuts, F1)).toEqual(none)
    })

    it("replaces an open glossary", () => {
        expect(press(glossary, F1)).toEqual(shortcuts)
    })

    it("brings them back when the glossary was opened over them", () => {
        expect(press(both, F1)).toEqual(shortcuts)
    })
})

describe("Shift+F1 toggles the glossary, which paints over the shortcuts", () => {
    it("opens, stacks and closes", () => {
        expect(press(none, SHIFT_F1)).toEqual(glossary)
        expect(press(shortcuts, SHIFT_F1)).toEqual(both)
        expect(press(glossary, SHIFT_F1)).toEqual(none)
    })
})

describe.each([
    ["Ctrl+K", "palette", { ctrlKey: true, code: "KeyK", key: "k" }],
    ["Ctrl+Shift+P", "palette", { ctrlKey: true, shiftKey: true, code: "KeyP", key: "P" }],
    ["Ctrl+Shift+F", "search", { ctrlKey: true, shiftKey: true, code: "KeyF", key: "F" }],
    ["Ctrl+Shift+R", "review", { ctrlKey: true, shiftKey: true, code: "KeyR", key: "R" }]
] as const)("%s never opens the %s behind a help window", (_chord, win, keys) => {
    it("opens and closes it with no help up", () => {
        expect(press(none, keys)).toEqual(only(win))
        expect(press(only(win), keys)).toEqual(none)
    })

    it("replaces whichever help windows are open", () => {
        for (const help of [shortcuts, glossary, both]) expect(press(help, keys)).toEqual(only(win))
    })

    it("uncovers it when help was opened over it, rather than closing it unseen", () => {
        expect(press(only(win, "shortcuts"), keys)).toEqual(only(win))
        expect(press(only(win, "glossary"), keys)).toEqual(only(win))
    })

    it("replaces the other two, so none is left hidden behind it", () => {
        const others = (["palette", "search", "review"] as const).filter((w) => w !== win)
        for (const other of others) {
            expect(press(only(other), keys)).toEqual(only(win))
            expect(press(only(other, "shortcuts"), keys)).toEqual(only(win))
        }
        expect(press(only(...others), keys)).toEqual(only(win))
    })

    it("lets F1 open over it", () => {
        expect(press(only(win), F1)).toEqual(only(win, "shortcuts"))
    })
})

/**
 * The shortcuts window never took focus, so what you typed went on into the palette, the search box
 * or the live terminal behind it, and review had the same fault: Enter would have run it. A server render runs no effects, so this renders the real window,
 * collects them, and runs them by hand against a stand-in document.
 */
describe.each([
    ["shortcuts", "shortcuts-modal", () => createElement(ShortcutsModal, { onClose: () => {} })],
    ["glossary", "shortcuts-modal", () => createElement(GlossaryLayer)],
    ["review", "review-panel", () => createElement(ReviewPanel)]
] as const)("the %s window takes the typing while it is open", (_name, cls, element) => {
    afterEach(() => vi.unstubAllGlobals())

    function open(): { html: string; focused: () => unknown; behind: object; dialog: object; tab: () => boolean; close: () => void } {
        const doc = { activeElement: null as unknown, body: {} }
        const keys: ((e: object) => void)[] = []
        const node = (extra: object = {}): object => {
            const self = { offsetParent: {}, tagName: "BUTTON", matches: () => false, getAttribute: () => null, focus: () => void (doc.activeElement = self), ...extra }
            return self
        }
        const button = node()
        const dialog = node({
            querySelectorAll: () => [button],
            addEventListener: (type: string, fn: (e: object) => void) => void (type === "keydown" && keys.push(fn)),
            removeEventListener: () => {},
            contains: (n: unknown) => n === button || n === dialog
        })
        const behind = node()
        doc.activeElement = behind
        vi.stubGlobal("document", doc)
        vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} })
        rendered.el = dialog
        rendered.effects = []
        useGlossary.setState(useGlossary.getInitialState(), true)
        useGlossary.getInitialState().open = true // a server render reads the initial state
        const html = renderToStaticMarkup(element())
        const undo = rendered.effects.map((run) => run())
        return {
            html,
            focused: () => doc.activeElement,
            behind,
            dialog,
            // Tab from the last control: true when the window keeps focus instead of letting it out.
            tab: () => {
                let kept = false
                doc.activeElement = button
                for (const fn of keys) fn({ key: "Tab", shiftKey: false, preventDefault: () => void (kept = true), stopPropagation: () => {} })
                return kept && doc.activeElement === button
            },
            close: () => undo.forEach((fn) => fn?.())
        }
    }

    it("focuses the window itself, not its first button, which a typed space would press", () => {
        const w = open()
        expect(w.focused()).toBe(w.dialog)
        expect(w.html).toMatch(new RegExp(`<div class="[^"]*\\b${cls}\\b[^"]*"[^>]* aria-modal="true"[^>]* tabindex="-1"`))
    })

    it("keeps Tab inside", () => {
        expect(open().tab()).toBe(true)
    })

    it("hands focus back to what was behind it on close", () => {
        const w = open()
        expect(w.focused()).toBe(w.dialog)
        w.close()
        expect(w.focused()).toBe(w.behind)
    })
})

/**
 * In Terminal view Ctrl+Shift+F is the terminal's own find, and TerminalView takes the key before
 * App sees it. The find bar opened behind whatever window was up, with the typing going into it.
 */
describe("Ctrl+Shift+F in the terminal never opens the find bar behind a window", () => {
    const view = parse(join(SRC, "components", "TerminalView.tsx"))

    /** Every node in TerminalView that `pick` accepts, as source text. */
    function lift(pick: (n: ts.Node) => ts.Node | false | undefined): string {
        const out: string[] = []
        const visit = (n: ts.Node): void => {
            const hit = pick(n)
            if (hit) out.push(hit.getText())
            ts.forEachChild(n, visit)
        }
        visit(view)
        expect(out).toHaveLength(1)
        return out[0]
    }

    /** Press the key, then let React's effect run if the state it depends on changed. */
    function find(open: Open, findOpen: boolean): { open: Open; findOpen: boolean; focused: boolean } {
        const now = { ...open }
        const { useStore, useGlossary } = stores(now)
        const state: Record<string, unknown> = { findOpen, findAsk: 0 }
        const setter = (k: string) => (v: unknown) => void (state[k] = typeof v === "function" ? v(state[k]) : v)
        const action = lift((n) => ts.isPropertyAssignment(n) && n.name.getText() === "KeyF" && n.initializer)
        const run = ts.transpile([...helpers(), `(${action})()`].join("\n"), { target: ts.ScriptTarget.ES2022 })
        new Function("e", "useStore", "useGlossary", "setFindOpen", "setFindAsk", run)({ repeat: false }, useStore, useGlossary, setter("findOpen"), setter("findAsk"))

        // The effect that moves focus to the bar, with the values it is keyed on.
        const effect = lift((n) => {
            if (!ts.isCallExpression(n) || n.expression.getText() !== "useEffect") return false
            return /^\(\) => \{\s*if \(findOpen\) findInputRef\.current\?\.focus\(\)/.test(n.arguments[0].getText()) && n
        })
        let focused = false
        const useEffect = (body: () => void, deps: unknown[]): void => {
            if (deps.some((d) => d !== findOpen && d !== 0)) body()
        }
        const js = ts.transpile(effect, { target: ts.ScriptTarget.ES2022 })
        new Function("useEffect", "findInputRef", "findOpen", "findAsk", "setFindResult", "paneRegistry", js)(
            useEffect,
            { current: { focus: () => void (focused = true) } },
            state.findOpen,
            state.findAsk,
            () => {},
            new Map()
        )
        return { open: now, findOpen: state.findOpen as boolean, focused }
    }

    it("toggles the bar with no window up", () => {
        expect(find(none, false)).toEqual({ open: none, findOpen: true, focused: true })
        expect(find(none, true)).toEqual({ open: none, findOpen: false, focused: false })
    })

    it.each(["shortcuts", "glossary", "palette", "search", "review"] as const)("replaces an open %s", (win) => {
        expect(find(only(win), false)).toEqual({ open: none, findOpen: true, focused: true })
    })

    it("uncovers and focuses a bar that a window was opened over, rather than closing it unseen", () => {
        for (const win of ["shortcuts", "glossary", "palette", "search", "review"] as const) {
            expect(find(only(win), true), win).toEqual({ open: none, findOpen: true, focused: true })
        }
        expect(find(only("palette", "shortcuts", "glossary"), true)).toEqual({ open: none, findOpen: true, focused: true })
    })
})
