import { describe, it, expect } from "vitest"
import ts from "typescript"
import { readdirSync, readFileSync } from "node:fs"
import { join, sep } from "node:path"

/**
 * One Escape closes one layer: the top one.
 *
 * `overlayStack.ts` exists for that, but only works for surfaces that use it. The glossary never
 * registered, and five windows closed on any Escape without asking whether they were on top, so
 * F1 over Settings and then Escape closed Settings and left the shortcuts up. Two rules:
 *
 *  1. a file that draws a dialog, menu or backdrop registers a layer;
 *  2. a keydown listener added by hand that answers Escape asks the stack first (`isTopLayer`,
 *     or `layerCount` for something that is not a layer itself).
 *
 * Source rules, read with the compiler's parser so a comment cannot satisfy them. They see
 * literal roles and class names, and listeners whose handler is in the same file. React
 * `onKeyDown` props are out of scope: they only hear keys pressed inside their own element.
 */
const SRC = join(__dirname, "..", "src", "renderer", "src")

/** Draws something that looks like an overlay and is not a layer. */
const NOT_A_LAYER: Record<string, string> = {
    "components/TerminalPane.tsx": "the paste question is a bar inside the pane; the terminal answers its keys"
}
/** Answers Escape by hand without the stack, on purpose. */
const OWN_ESCAPE: Record<string, string> = {
    "App.tsx": "Escape drops a held Ctrl+Shift+K walk, which is a gesture and not a layer",
    "components/DiffComments.tsx": "listens on its own textarea, so it only hears its own keys"
}

const OVERLAY_ROLES = new Set(["dialog", "alertdialog", "menu"])
const BACKDROP = /(^|\s)(switcher|modal|drawer)-backdrop(\s|$)/
const REGISTERS = new Set(["useLayer", "usePopover", "openLayer"])
const ASKS = new Set(["isTopLayer", "layerCount"])

interface Found {
    overlay: boolean
    registers: boolean
    /** Lines of hand-added keydown listeners that answer Escape without asking the stack. */
    unchecked: number[]
}

function some(n: ts.Node, hit: (n: ts.Node) => boolean): boolean {
    return hit(n) || !!ts.forEachChild(n, (c) => some(c, hit) || undefined)
}
const isCallTo = (n: ts.Node, names: Set<string>): boolean =>
    ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)

function scan(text: string): Found {
    const src = ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const found: Found = { overlay: false, registers: false, unchecked: [] }

    /** The nearest `const name = <function>` or `function name` around `from`. */
    const resolveFn = (name: string, from: ts.Node): ts.Node | null => {
        for (let scope: ts.Node | undefined = from.parent; scope; scope = scope.parent) {
            if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
            for (const st of scope.statements) {
                if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st
                if (!ts.isVariableStatement(st)) continue
                const d = st.declarationList.declarations.find((x) => x.name.getText() === name)
                if (d?.initializer) return d.initializer
            }
        }
        return null
    }

    const visit = (n: ts.Node): void => {
        if (isCallTo(n, REGISTERS)) found.registers = true
        if (ts.isJsxAttribute(n) && n.initializer) {
            const attr = n.name.getText()
            const literals = (hit: (s: string) => boolean): boolean =>
                some(n.initializer!, (c) => ts.isStringLiteralLike(c) && hit(c.text))
            if (attr === "role" && literals((s) => OVERLAY_ROLES.has(s))) found.overlay = true
            if (attr === "className" && literals((s) => BACKDROP.test(s))) found.overlay = true
        }
        if (
            ts.isCallExpression(n) &&
            ts.isPropertyAccessExpression(n.expression) &&
            n.expression.name.text === "addEventListener" &&
            n.arguments[0] &&
            ts.isStringLiteralLike(n.arguments[0]) &&
            n.arguments[0].text === "keydown" &&
            n.arguments[1]
        ) {
            const arg = n.arguments[1]
            const fn = ts.isIdentifier(arg) ? resolveFn(arg.text, n) : arg
            const escape = !!fn && some(fn, (c) => ts.isStringLiteralLike(c) && c.text === "Escape")
            if (escape && !some(fn!, (c) => isCallTo(c, ASKS))) {
                found.unchecked.push(src.getLineAndCharacterOfPosition(n.getStart()).line + 1)
            }
        }
        ts.forEachChild(n, visit)
    }
    visit(src)
    return found
}

describe("the scanner itself", () => {
    const overlay = (jsx: string): boolean => scan(`const x = ${jsx}`).overlay
    it("sees an overlay by role or backdrop class, and not in other markup", () => {
        expect(overlay('<div role="dialog" />')).toBe(true)
        expect(overlay('<div role={big ? "dialog" : "menu"} />')).toBe(true)
        expect(overlay('<div className="switcher-backdrop" />')).toBe(true)
        expect(overlay('<div className={"modal-backdrop" + x} />')).toBe(true)
        expect(overlay('<div role="listbox" className="backdrop-note" />')).toBe(false)
        expect(scan('// role="dialog"\nconst s = "switcher-backdrop"').overlay).toBe(false)
    })

    it("sees a registration only as a call", () => {
        expect(scan("useLayer(true, ref)").registers).toBe(true)
        expect(scan('import { useLayer } from "./usePopover" // useLayer(true)').registers).toBe(false)
    })

    const listener = (body: string, how = "h"): number =>
        scan(`function f() { const h = (e) => { ${body} }; window.addEventListener("keydown", ${how}) }`).unchecked.length
    it("flags an Escape listener that does not ask whether it is on top", () => {
        expect(listener('if (e.key === "Escape") close()')).toBe(1)
        expect(listener('if (e.key !== "Escape") return /* isTopLayer(id) */')).toBe(1)
        expect(listener("", '(e) => { if (e.key === "Escape") close() }')).toBe(1)
        expect(listener('if (e.key === "Escape" && isTopLayer(id)) close()')).toBe(0)
        expect(listener('if (e.key === "Enter") go()')).toBe(0)
    })

    it("reads the handler in scope, not another of the same name", () => {
        const two = `
            function a() { const h = (e) => { if (e.key === "Escape") x() }; window.addEventListener("keydown", h) }
            function b() { const h = (e) => { if (e.key === "Enter") x() }; window.addEventListener("keydown", h) }`
        expect(scan(two).unchecked).toEqual([2])
    })
})

describe("one Escape closes the top layer", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => ({ file: f.split(sep).join("/"), ...scan(readFileSync(join(SRC, f), "utf8")) }))

    it("finds the overlays and the listeners at all", () => {
        expect(files.filter((f) => f.overlay).length).toBeGreaterThan(8)
        expect(files.some((f) => f.file === "App.tsx" && f.unchecked.length > 0)).toBe(true)
    })

    it("every overlay registers a layer", () => {
        const bad = files.filter((f) => f.overlay && !f.registers && !(f.file in NOT_A_LAYER))
        expect(bad.map((f) => f.file)).toEqual([])
    })

    it("every hand-added Escape listener asks whether it is on top", () => {
        const bad = files.filter((f) => !(f.file in OWN_ESCAPE)).flatMap((f) => f.unchecked.map((l) => `${f.file}:${l}`))
        expect(bad).toEqual([])
    })

    it("has no exemption that is no longer needed", () => {
        const by = new Map(files.map((f) => [f.file, f]))
        const stale = [
            ...Object.keys(NOT_A_LAYER).filter((f) => !by.get(f)?.overlay || by.get(f)!.registers),
            ...Object.keys(OWN_ESCAPE).filter((f) => !by.get(f)?.unchecked.length)
        ]
        expect(stale).toEqual([])
    })
})
