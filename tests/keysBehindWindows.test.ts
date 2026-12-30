import { afterEach, describe, it, expect, vi } from "vitest"
import ts from "typescript"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { SearchModal } from "../src/renderer/src/components/SearchModal"
import { closeLayer, modalOpen, openLayer } from "../src/renderer/src/overlayStack"
import { useStore } from "../src/renderer/src/store"
import { keepTabInside } from "../src/renderer/src/tabTrap"

/**
 * The app-wide keys kept working on the page behind an open window: Ctrl+Tab changed session,
 * Ctrl+Shift+I opened the composer and Ctrl+Shift+K changed project, all out of sight. And with a
 * confirm box up, F1 or Ctrl+Shift+P opened a window underneath it that took the typing.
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

/** The one node in `file` that `pick` accepts, as source text. */
function lift(file: string, pick: (n: ts.Node) => ts.Node | false | undefined): string {
    const out: string[] = []
    const visit = (n: ts.Node): void => {
        const hit = pick(n)
        if (hit) out.push(hit.getText())
        ts.forEachChild(n, visit)
    }
    visit(parse(file))
    expect(out).toHaveLength(1)
    return out[0]
}

const FLAGS = { shortcuts: "shortcutsOpen", palette: "paletteOpen", search: "searchOpen", review: "reviewOpen" } as const
type Up = keyof typeof FLAGS | "glossary" | "settings" | "confirm"
/** Class, and whether it is drawn on the layer the palette shares (`.switcher-backdrop`). */
const DIALOGS: Record<Up, [cls: string, switcher: boolean]> = {
    shortcuts: ["shortcuts-modal", true],
    glossary: ["shortcuts-modal", true],
    palette: ["palette", true],
    search: ["search-modal", true],
    review: ["review-panel", true],
    settings: ["settings-modal", false],
    confirm: ["confirm-dialog", true]
}
const ALL = Object.keys(DIALOGS) as Up[]

/** Run `code` with `up` open and the names App.tsx and appWindows.ts use standing in; returns what it did. */
function run(code: string, up: Up[], vars: Record<string, unknown> = {}): string[] {
    const did: string[] = []
    const note = (what: string) => (): void => void did.push(what)
    const flags = Object.fromEntries(Object.entries(FLAGS).map(([w, f]) => [f, up.includes(w as Up)]))
    const setters = Object.fromEntries(
        Object.entries(FLAGS).map(([w, f]) => ["set" + f[0].toUpperCase() + f.slice(1), (v: boolean) => void did.push(`${w} ${v}`)])
    )
    const state = {
        ...flags,
        ...setters,
        view: "terminal",
        activeId: "p1",
        zoomedPane: null,
        projectCycle: null,
        composerOpen: false,
        projects: [{ id: "p1" }, { id: "p2" }],
        setView: (v: string) => void did.push("view " + v),
        setComposerOpen: note("composer"),
        cycleProject: note("walk"),
        // true: something was jumped to. With nothing waiting the chord now
        // says so in a toast; that path is the store's, not this harness's.
        jumpToPending: () => (did.push("pending"), true),
        toggleZoomPane: note("zoom"),
        jumpToTerm: note("session"),
        focusPane: note("pane"),
        setActiveProject: note("project"),
        activePane: () => "t1",
        tabsFor: () => [],
        sessions: () => []
    }
    const layers = up.map((w) => {
        const [cls, switcher] = DIALOGS[w]
        const el = {
            getAttribute: () => "true",
            matches: (s: string) => s.split(", ").includes("." + cls),
            closest: (s: string) => (s === ".switcher-backdrop" && switcher ? {} : null)
        }
        return openLayer(() => el as unknown as Element)
    })
    const scope: Record<string, unknown> = {
        useStore: { getState: () => state },
        useGlossary: { getState: () => ({ open: up.includes("glossary"), setOpen: (v: boolean) => void did.push(`glossary ${v}`) }) },
        modalOpen,
        shellOwnsChord: () => false,
        inTerminal: () => false,
        PANE_DIRS: { ArrowLeft: "left" },
        DECK_VIEWS: [{ view: "mission" }, { view: "terminal" }],
        viewKeysLive: () => true,
        paneAtIndex: () => "t2",
        nextSession: () => "t2",
        pickInDirection: () => "t2",
        paneRects: () => [],
        toast: note("toast"),
        ...vars
    }
    const helpers = parse("appWindows.ts").statements.filter((s) => !ts.isImportDeclaration(s)).map((s) => s.getText().replace(/^export /, ""))
    const js = ts.transpile([...helpers, code].join("\n"), { target: ts.ScriptTarget.ES2022 })
    try {
        new Function(...Object.keys(scope), js)(...Object.values(scope))
    } finally {
        layers.forEach(closeLayer)
    }
    return did
}

/** Press a key in App's own handler. */
function press(keys: Partial<KeyboardEvent>, up: Up[]): string[] {
    const handler = lift("App.tsx", (n) => ts.isVariableDeclaration(n) && n.name.getText() === "handler" && n.initializer)
    const e = { ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, repeat: false, key: "", preventDefault: () => {}, stopPropagation: () => {}, ...keys }
    return run(`(${handler})(e)`, up, { e })
}

const alt = { ctrlKey: false, altKey: true }
const PAGE_KEYS: [string, Partial<KeyboardEvent>, string[]][] = [
    ["Ctrl+Tab", { code: "Tab" }, ["session"]],
    ["Ctrl+1", { code: "Digit1" }, ["view mission"]],
    ["Ctrl+Shift+I", { shiftKey: true, code: "KeyI" }, ["view terminal", "composer"]],
    ["Ctrl+Shift+J", { shiftKey: true, code: "KeyJ" }, ["pending"]],
    ["Ctrl+Shift+Z", { shiftKey: true, code: "KeyZ" }, ["zoom"]],
    ["Alt+1", { ...alt, code: "Digit1" }, ["session"]],
    ["Alt+Left", { ...alt, code: "ArrowLeft" }, ["pane"]]
]

describe.each(PAGE_KEYS)("%s acts on the page", (_chord, keys, does) => {
    it("works with nothing open", () => {
        expect(press(keys, [])).toEqual(does)
    })
    it.each(ALL)("does nothing behind %s", (up) => {
        expect(press(keys, [up])).toEqual([])
    })
})

describe("Ctrl+Shift+K walks the recent projects", () => {
    const keys = { shiftKey: true, code: "KeyK" }
    it("works with nothing open, and from the palette, which it closes", () => {
        expect(press(keys, [])).toEqual(["walk"])
        expect(press(keys, ["palette"])).toEqual(["walk"])
    })
    it.each(ALL.filter((w) => w !== "palette"))("does nothing behind %s", (up) => {
        expect(press(keys, [up])).toEqual([])
        expect(press(keys, ["palette", up])).toEqual([])
    })
})

describe("Alt+Down is left to a dropdown inside a window", () => {
    it("is not taken", () => {
        const preventDefault = vi.fn()
        press({ ...alt, code: "ArrowLeft", preventDefault }, ["settings"])
        expect(preventDefault).not.toHaveBeenCalled()
    })
})

describe.each([
    ["Ctrl+K", { code: "KeyK", key: "k" }, "palette true"],
    ["Ctrl+Shift+P", { shiftKey: true, code: "KeyP" }, "palette true"],
    ["Ctrl+Shift+R", { shiftKey: true, code: "KeyR" }, "review true"],
    ["F1", { ctrlKey: false, code: "F1" }, "shortcuts true"],
    ["Shift+F1", { ctrlKey: false, shiftKey: true, code: "F1" }, "glossary true"]
] as [string, Partial<KeyboardEvent>, string][])("%s opens a window", (_chord, keys, opens) => {
    it("works with nothing open, and over a dialog it is drawn on top of", () => {
        expect(press(keys, [])).toEqual([opens])
        expect(press(keys, ["settings"])).toEqual([opens])
    })
    it("does not open one hidden behind a confirm", () => {
        expect(press(keys, ["confirm"])).toEqual([])
        expect(press(keys, ["palette", "confirm"])).toEqual([])
    })
})

describe("File > Open Recent", () => {
    const pick = (up: Up[]): string[] => {
        const onCommand = lift(
            "App.tsx",
            (n) => ts.isCallExpression(n) && n.expression.getText() === "window.api.menu.onCommand" && n.arguments[0]
        )
        return run(`(${onCommand})({ command: "project:activate", projectId: "p2" })`, up)
    }
    it("switches project, closing a window that would cover it", () => {
        expect(pick([])).toEqual(["project"])
        expect(pick(["palette"])).toEqual(["palette false", "project"])
        expect(pick(["glossary"])).toEqual(["glossary false", "project"])
    })
    it("says why it did not, behind a dialog that has to be answered or closed first", () => {
        expect(pick(["settings"])).toEqual(["toast"])
        expect(pick(["confirm", "palette"])).toEqual(["toast"])
    })
})

describe("the Browser's own Ctrl+L and Ctrl+Shift+R", () => {
    const elsewhere = (covered: boolean, inField: boolean): boolean => {
        const fn = lift("components/BrowserPanel.tsx", (n) => ts.isFunctionDeclaration(n) && n.name?.text === "typingElsewhere" && n)
        const js = ts.transpile(fn + "\nreturn typingElsewhere()", { target: ts.ScriptTarget.ES2022 })
        return new Function("document", "pageCovered", js)({ activeElement: { closest: () => (inField ? {} : null) } }, () => covered)
    }
    it("stand down behind a window as well as in another field", () => {
        expect(elsewhere(false, false)).toBe(false)
        expect(elsewhere(false, true)).toBe(true)
        expect(elsewhere(true, false)).toBe(true)
    })
})

describe("a dialog keeps Tab inside", () => {
    afterEach(() => vi.unstubAllGlobals())

    /** Press Tab with focus on `from` in a dialog holding `count` controls; returns where focus is. */
    function tab(count: number, from: number | "dialog", shiftKey = false): string {
        const doc = { activeElement: null as unknown }
        vi.stubGlobal("document", doc)
        const controls = Array.from({ length: count }, () => {
            const c = { offsetParent: {}, focus: () => void (doc.activeElement = c) }
            return c
        })
        const el = { querySelectorAll: () => controls }
        doc.activeElement = from === "dialog" ? el : controls[from]
        let taken = false
        keepTabInside(el as unknown as HTMLElement, { key: "Tab", shiftKey, preventDefault: () => void (taken = true) })
        if (!taken) return "browser moves it"
        return doc.activeElement === el ? "dialog" : "control " + controls.indexOf(doc.activeElement as (typeof controls)[0])
    }

    it("wraps at both ends and leaves the middle alone", () => {
        expect(tab(3, 2)).toBe("control 0")
        expect(tab(3, 0, true)).toBe("control 2")
        expect(tab(3, 1)).toBe("browser moves it")
        expect(tab(3, 1, true)).toBe("browser moves it")
    })
    it("wraps back from the dialog itself, which has the focus when it opens", () => {
        expect(tab(3, "dialog", true)).toBe("control 2")
        expect(tab(3, "dialog")).toBe("browser moves it")
    })
    it("stays put with nothing to focus", () => {
        expect(tab(0, "dialog")).toBe("dialog")
    })

    it("in every component that draws an aria-modal dialog", () => {
        const files = readdirSync(join(SRC, "components")).filter((f) => f.endsWith(".tsx"))
        const dialogs = files.filter((f) => /aria-modal="true"/.test(readFileSync(join(SRC, "components", f), "utf8")))
        expect(dialogs.length).toBeGreaterThan(3)
        const calls = (f: string): boolean => {
            let hit = false
            const visit = (n: ts.Node): void => {
                if (ts.isCallExpression(n) && n.expression.getText() === "keepTabInside") hit = true
                ts.forEachChild(n, visit)
            }
            visit(parse("components/" + f))
            return hit
        }
        expect(dialogs.filter((f) => !calls(f))).toEqual([])
    })
})

describe("Escape closes search and the palette wherever focus is", () => {
    afterEach(() => vi.unstubAllGlobals())

    it("closes search with focus behind it, and not from under another layer", () => {
        const win: ((e: object) => void)[] = []
        vi.stubGlobal("window", { addEventListener: (_t: string, fn: (e: object) => void) => void win.push(fn), removeEventListener: () => {} })
        rendered.el = { focus: () => {}, querySelector: () => null }
        rendered.effects = []
        useStore.setState({ searchOpen: true })
        renderToStaticMarkup(createElement(SearchModal))
        const undo = rendered.effects.map((fn) => fn())
        const esc = { key: "Escape", defaultPrevented: false, preventDefault: () => {}, stopImmediatePropagation: () => {} }
        const over = openLayer()
        win.forEach((fn) => fn(esc))
        expect(useStore.getState().searchOpen).toBe(true)
        closeLayer(over)
        win.forEach((fn) => fn(esc))
        expect(useStore.getState().searchOpen).toBe(false)
        undo.forEach((fn) => fn?.())
    })

    it("does the same in the palette", () => {
        const call = lift("components/CommandPalette.tsx", (n) => ts.isCallExpression(n) && n.expression.getText() === "useLayerEscape" && n)
        expect(call).toBe("useLayerEscape(layer, true, close)")
    })
})
