import { describe, it, expect } from "vitest"
import ts from "typescript"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * F1 over the glossary opened the shortcuts BEHIND it: both windows share one z-index and the
 * glossary is mounted later, so it is always painted on top. The next Escape then closed the
 * shortcuts, the window nobody could see.
 *
 * App's key handler lives inside an effect, so this lifts its F1 branches out of the source and
 * runs them against two stand-in stores.
 */
const APP = join(__dirname, "..", "src", "renderer", "src", "App.tsx")

function f1Branches(): string {
    const src = ts.createSourceFile("App.tsx", readFileSync(APP, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const found: string[] = []
    const visit = (n: ts.Node): void => {
        if (ts.isIfStatement(n) && /\be\.key === "F1"/.test(n.expression.getText())) {
            found.push(n.getText())
            return
        }
        ts.forEachChild(n, visit)
    }
    visit(src)
    expect(found, "App.tsx should answer F1 and Shift+F1").toHaveLength(2)
    return ts.transpile(found.join("\n"), { target: ts.ScriptTarget.ES2022 })
}

interface Open {
    shortcuts: boolean
    glossary: boolean
}

function press(open: Open, shiftKey = false): Open {
    const now = { ...open }
    const useStore = {
        getState: () => ({ shortcutsOpen: now.shortcuts, setShortcutsOpen: (v: boolean) => void (now.shortcuts = v) })
    }
    const useGlossary = { getState: () => ({ open: now.glossary, setOpen: (v: boolean) => void (now.glossary = v) }) }
    const e = { code: "F1", key: "F1", shiftKey, preventDefault: () => {} }
    new Function("e", "useStore", "useGlossary", f1Branches())(e, useStore, useGlossary)
    return now
}

const none: Open = { shortcuts: false, glossary: false }
const shortcuts: Open = { shortcuts: true, glossary: false }
const glossary: Open = { shortcuts: false, glossary: true }
const both: Open = { shortcuts: true, glossary: true }

describe("F1 always shows the shortcuts, never hides them behind the glossary", () => {
    it("opens and closes them with no glossary up", () => {
        expect(press(none)).toEqual(shortcuts)
        expect(press(shortcuts)).toEqual(none)
    })

    it("replaces an open glossary", () => {
        expect(press(glossary)).toEqual(shortcuts)
    })

    it("brings them back when the glossary was opened over them", () => {
        expect(press(both)).toEqual(shortcuts)
    })
})

describe("Shift+F1 toggles the glossary, which paints over the shortcuts", () => {
    it("opens, stacks and closes", () => {
        expect(press(none, true)).toEqual(glossary)
        expect(press(shortcuts, true)).toEqual(both)
        expect(press(glossary, true)).toEqual(none)
    })
})
