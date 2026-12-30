import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { shortcutGroups } from "../src/renderer/src/shortcuts"

/**
 * The shortcut reference against the handlers it describes.
 *
 * tests/shortcuts.test.ts checks the list is internally consistent - no chord
 * twice, every row described, the view range derived from the deck. All of that
 * was true of the two arrays it replaced, and both were still wrong: the overlay
 * called Ctrl+Shift+J "Agents inbox" for weeks after that drawer was deleted,
 * and Settings had fallen ten bindings behind. Internal consistency cannot catch
 * either, because neither list ever mentioned App.tsx.
 *
 * So this file pins the list to the source. Both directions matter and they
 * catch different bugs:
 *
 *   - forward: a documented chord whose handler is gone or renamed. The
 *     "Agents inbox" shape - the reference promising a keystroke that does
 *     nothing.
 *   - reverse: a bound chord nobody documented. The "ten bindings behind" shape
 *     - the app growing a keystroke the reference never learned about.
 *
 * Deliberately crude, in the manner of tests/signalSites.test.ts: it looks for
 * the literal guard text, and it is not a parser. What it buys is that the two
 * halves cannot both be edited by accident - moving a binding means moving its
 * row in WIRING, which means reading the doc row next to it.
 */

const src = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url))
const APP = src("../src/renderer/src/App.tsx")
const TERMINAL = src("../src/renderer/src/components/TerminalView.tsx")
const EDITOR = src("../src/renderer/src/components/EditorPanel.tsx")
const BROWSER = src("../src/renderer/src/components/BrowserPanel.tsx")
const MAIN = src("../src/main/index.ts")

/**
 * A file's executable text: line and block comments blanked, newlines kept.
 *
 * Commenting a handler out is the cheapest way to break a documented chord, and
 * a scan that a `//` can satisfy reports a confidence it does not have.
 */
function stripComments(text: string): string {
    let inBlock = false
    return text
        .split("\n")
        .map((raw) => {
            let l = raw
            if (inBlock) {
                const end = l.indexOf("*/")
                if (end === -1) return ""
                l = " ".repeat(end + 2) + l.slice(end + 2)
                inBlock = false
            }
            // Block comments opened and closed on this line, repeatedly.
            for (;;) {
                const open = l.indexOf("/*")
                if (open === -1) break
                const end = l.indexOf("*/", open + 2)
                if (end === -1) {
                    inBlock = true
                    l = l.slice(0, open)
                    break
                }
                l = l.slice(0, open) + " ".repeat(end + 2 - open) + l.slice(end + 2)
            }
            const line = l.indexOf("//")
            return line === -1 ? l : l.slice(0, line)
        })
        .join("\n")
}

const code = (path: string): string => stripComments(readFileSync(path, "utf8"))

/** The `e.code` a Ctrl+Shift chord arrives as, for the printable-key family. */
const CODE_FOR: Record<string, string> = {
    Enter: "Enter",
    "\\": "Backslash",
    "-": "Minus",
    "]": "BracketRight",
    "[": "BracketLeft"
}

const codeOf = (key: string): string | undefined =>
    CODE_FOR[key] ?? (/^[A-Za-z]$/.test(key) ? `Key${key.toUpperCase()}` : undefined)

/**
 * Every documented chord, and the guard in source that makes it real.
 *
 * Ctrl+Shift+<key> rows are derived rather than typed, so the common case
 * cannot be mistyped; everything with a shape of its own is spelled out. A row
 * here is a claim about a file, which is why the file is named next to it.
 */
function wiringFor(keys: string): { file: string; needle: string } | undefined {
    // The shapes of their own come first: Ctrl+Shift+Tab reads as a Ctrl+Shift
    // chord but is bound by the Tab guard, not by an `e.code === "KeyTab"` that
    // does not exist.
    const special = specialWiring(keys)
    if (special) return special
    const shift = keys.match(/^Ctrl \+ Shift \+ (.+)$/)
    if (shift) {
        const c = codeOf(shift[1])
        if (!c) return undefined
        // Ctrl+Shift+I and Ctrl+Shift+Z sit with the global handler on purpose:
        // TerminalView's handler early-returns outside Terminal view, which once
        // made the composer chord dead everywhere the launcher advertised it.
        const global = ["KeyP", "KeyF", "KeyB", "KeyR", "KeyI", "KeyK", "KeyJ", "KeyZ"]
        if (global.includes(c)) return { file: APP, needle: `e.shiftKey && e.code === "${c}"` }
        return { file: TERMINAL, needle: `${c}: () =>` }
    }
    return undefined
}

function specialWiring(keys: string): { file: string; needle: string } | undefined {
    switch (keys) {
        case "Ctrl + K":
            return { file: APP, needle: `!e.shiftKey && e.key.toLowerCase() === "k"` }
        // Matched on `e.key`, not `e.code`, because the File menu replays this
        // chord through `sendInputEvent` - which is reliable about `key`.
        case "Ctrl + O":
            return { file: APP, needle: `!e.shiftKey && e.key.toLowerCase() === "o"` }
        case "Ctrl + Tab":
        case "Ctrl + Shift + Tab":
            return { file: APP, needle: `mod && e.code === "Tab"` }
        case "F1":
            return { file: APP, needle: `e.code === "F1"` }
        case "Shift + F1":
            return { file: APP, needle: `e.key === "F1") && e.shiftKey` }
        case "Alt + arrows":
            return { file: APP, needle: `e.altKey && !mod && PANE_DIRS[e.code]` }
        case "Ctrl + Alt + Shift + arrows":
            return { file: APP, needle: `e.ctrlKey && e.altKey && e.shiftKey && PANE_DIRS[e.code]` }
        case "Alt + 1 … 9":
            return { file: APP, needle: `e.altKey && !mod && /^Digit[1-9]$/.test(e.code)` }
        // Matched on the physical key: with Ctrl+Alt held, `e.key` is the
        // layout's AltGr level, not a backslash.
        case "Ctrl + Alt + \\":
            return { file: TERMINAL, needle: `e.ctrlKey && e.altKey && !e.shiftKey && e.code === "Backslash"` }
        case "Ctrl + = / -":
            return { file: TERMINAL, needle: `e.ctrlKey ? zoomChordStep(e) : null` }
        case "Ctrl + L":
            return { file: BROWSER, needle: `!e.shiftKey && e.code === "KeyL"` }
        // Not a renderer handler: Windows shows an auto-hidden menu bar on Alt,
        // and that is the window option main sets.
        case "Alt":
            return { file: MAIN, needle: `autoHideMenuBar: true` }
        case "Ctrl + S":
            return { file: EDITOR, needle: `monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS` }
        default:
            // The Ctrl+1…N row carries the deck's own length, so it is matched
            // by shape rather than by text.
            if (/^Ctrl \+ 1 … \d+$/.test(keys))
                return { file: APP, needle: `mod && !e.shiftKey && /^Digit[1-9]$/.test(e.code)` }
            return undefined
    }
}

// The real deck: five keys since Tasks came back from More (ideas round), and
// the Ctrl+1…N row is derived from the length. Passed in as a fixture rather than imported so this file stays free of
// React (`DECK_VIEWS` lives in a component module) - which is also why it has to
// be kept honest by hand. tests/shortcuts.test.ts imports the real array.
const DECK = ["Mission", "Terminal", "Browser", "Editor", "Tasks"]
const documented = shortcutGroups(DECK).flatMap((g) => g.items.map(([keys]) => keys))

describe("the shortcut reference against the handlers", () => {
    it("knows where every documented chord is bound", () => {
        // A doc row with no wiring row is a promise nobody checked. Adding a
        // chord to shortcuts.ts fails here until it names its handler.
        const unmapped = documented.filter((keys) => !wiringFor(keys))
        expect(unmapped).toEqual([])
    })

    it("finds every documented chord's handler in source", () => {
        const missing: string[] = []
        for (const keys of documented) {
            const w = wiringFor(keys)
            if (!w) continue
            if (!code(w.file).includes(w.needle)) missing.push(`${keys} → ${w.needle}`)
        }
        expect(missing).toEqual([])
    })

    /**
     * Chords that are wired and deliberately NOT in the reference.
     *
     * Exactly one, and it is a deprecation: `Ctrl+Shift+P` opened the command
     * palette and `Ctrl+K` opened the project switcher until 2026-09-14, when
     * the two surfaces merged into one. Two published chords for one surface
     * would teach a stranger a distinction the app no longer has, so the alias
     * left shortcuts.ts and the F1 overlay and stays wired for one release -
     * a beta user's muscle memory is the thing being changed, and two doors into
     * one room costs nothing while it is being changed.
     *
     * A list, with its length pinned, rather than a loosened assertion: the rule
     * still catches the app growing a keystroke the reference never learned
     * about, which is how Settings fell ten bindings behind.
     */
    // Empty since audit2 TERMINAL-7: Ctrl+Shift+P was published again as the
    // find-anything chord that works inside a terminal, where Ctrl+K is the
    // shell's kill-line.
    const UNPUBLISHED: string[] = []

    it("documents every global Ctrl+Shift chord App.tsx binds", () => {
        const bound = [...code(APP).matchAll(/e\.shiftKey && e\.code === "(\w+)"/g)].map(
            (m) => m[1]
        )
        expect(bound.length, "the global handler's shape changed - update the scan").toBeGreaterThan(
            5
        )
        const documentedCodes = new Set(
            documented.map((k) => wiringFor(k)?.needle.match(/"(Key\w+)"/)?.[1]).filter(Boolean)
        )
        expect(
            bound.filter((c) => !documentedCodes.has(c) && !UNPUBLISHED.includes(c)),
            "An undocumented chord. Add it to shortcuts.ts, or to UNPUBLISHED " +
                "with the release it is removed in."
        ).toEqual([])
    })

    it("keeps the unpublished list to the one deprecation, and keeps it real", () => {
        // Both directions. An entry that stopped being wired is a rule
        // protecting nothing; an entry that got itself documented is a chord
        // that should have left this list. And the length is pinned so the list
        // cannot quietly become the place undocumented chords go to live.
        expect(UNPUBLISHED).toHaveLength(0)
        const bound = [...code(APP).matchAll(/e\.shiftKey && e\.code === "(\w+)"/g)].map(
            (m) => m[1]
        )
        const documentedCodes = new Set(
            documented.map((k) => wiringFor(k)?.needle.match(/"(Key\w+)"/)?.[1]).filter(Boolean)
        )
        for (const c of UNPUBLISHED) {
            expect(bound, `${c} is listed as unpublished but nothing binds it`).toContain(c)
            expect(documentedCodes, `${c} is documented now - drop it`).not.toContain(c)
        }
    })

    /**
     * The reverse of the pin above, aimed at PROSE rather than at the list.
     *
     * `shortcuts.ts` dropped `Ctrl+Shift+P` and the two tests above proved it
     * gone from the list - while `ShortcutsModal`'s hand-written footer went on
     * publishing the chord, and went on calling the surface "the command
     * palette" three rows under `Ctrl + K - Find anything`. Same window, one
     * surface, two names, and a pin that passed throughout: the list was never
     * where the contradiction lived.
     *
     * So a chord that left the reference has to leave every rendered word in
     * the renderer, not just the array.
     */
    it("publishes no unpublished chord in any renderer surface's prose", () => {
        const files = readdirSync(fileURLToPath(new URL("../src/renderer/src", import.meta.url)), {
            recursive: true,
            encoding: "utf8"
        }).filter((f) => f.endsWith(".tsx"))
        const guilty: string[] = []
        for (const c of UNPUBLISHED) {
            const key = c.replace(/^Key/, "")
            for (const f of files) {
                const text = code(src("../src/renderer/src/" + f.replace(/\\/g, "/")))
                if (text.includes(`Ctrl + Shift + ${key}`) || text.includes(`Ctrl+Shift+${key}`))
                    guilty.push(`${f} still publishes Ctrl+Shift+${key}`)
            }
        }
        expect(guilty).toEqual([])
    })

    it("calls the merged surface by one name in the F1 overlay", () => {
        // It finds sessions and projects too, and Ctrl+K's own row already
        // says so. "The command palette" is the name of the half of it that
        // was merged away on 2026-09-14.
        expect(
            code(src("../src/renderer/src/components/ShortcutsModal.tsx")).toLowerCase()
        ).not.toContain("command palette")
    })

    it("gives Ctrl+Shift+R to the Browser view's hard reload, and only there", () => {
        // Two rows share the chord (Review in Global, hard reload in Browser),
        // and the generic scan above can only check App's half. The other half
        // is BrowserPanel binding it AND App stepping aside in that view -
        // without the step-aside both fire and Review opens over the reload.
        expect(code(BROWSER)).toContain(`e.shiftKey && e.code === "KeyR"`)
        const app = code(APP)
        const at = app.indexOf(`e.shiftKey && e.code === "KeyR"`)
        expect(app.slice(at, at + 400)).toContain(`s.view === "browser"`)
    })

    it("documents every chord in TerminalView's map", () => {
        const map = code(TERMINAL).match(/const map: Record<string, \(\) => void> = \{([^}]*)\}/s)
        expect(map, "TerminalView's keymap shape changed - update the scan").not.toBeNull()
        const bound = [...map![1].matchAll(/^\s*(\w+): \(\) =>/gm)].map((m) => m[1])
        expect(bound.length).toBeGreaterThan(5)
        const documentedCodes = new Set(
            shortcutGroups(DECK)
                .find((g) => g.title === "Terminal")!
                .items.map(([keys]) => codeOf(keys.replace(/^Ctrl \+ Shift \+ /, "")))
        )
        expect(bound.filter((c) => !documentedCodes.has(c))).toEqual([])
    })
})
