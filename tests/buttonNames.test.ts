import { describe, it, expect } from "vitest"
import ts from "typescript"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"

/**
 * A button that shows only a symbol must say its name (`aria-label`).
 *
 * `×`, `↑` or an icon is read out as "times", "up arrow" or just "button", and `data-tip` is a
 * visual tooltip no screen reader sees. e76b6d0 named three such buttons by hand and left 26
 * more. `IconButton` already mirrors its tip into `aria-label`; this covers the buttons written
 * out as a raw `<button>`.
 *
 * It flags only what it can prove renders no words. An expression it cannot read (`{label}`, a
 * call, a component other than Icon) counts as words, so the scan can miss a button but does not
 * raise a false alarm on one that has text. The same goes for a button given `{...props}`.
 */
const SRC = join(__dirname, "..", "src", "renderer", "src")
const NAMES = new Set(["aria-label", "aria-labelledby"])

/** Whether this JSX child could put a word on screen. Unknown means yes. */
function mayShowWords(n: ts.Node): boolean {
    if (ts.isJsxText(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return /[\p{L}\p{N}]/u.test(n.text)
    if (ts.isJsxExpression(n)) return !!n.expression && mayShowWords(n.expression)
    if (ts.isParenthesizedExpression(n)) return mayShowWords(n.expression)
    if (ts.isConditionalExpression(n)) return mayShowWords(n.whenTrue) || mayShowWords(n.whenFalse)
    // `cond && <x/>` renders its right side (a falsy left side here renders nothing).
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        return mayShowWords(n.right)
    }
    if (n.kind === ts.SyntaxKind.NullKeyword || n.kind === ts.SyntaxKind.FalseKeyword) return false
    if (ts.isJsxFragment(n)) return n.children.some(mayShowWords)
    if (ts.isJsxSelfClosingElement(n)) {
        const tag = n.tagName.getText()
        return tag !== "Icon" && !/^[a-z]/.test(tag)
    }
    if (ts.isJsxElement(n)) {
        return !/^[a-z]/.test(n.openingElement.tagName.getText()) || n.children.some(mayShowWords)
    }
    return true
}

/** The raw `<button>`s in one file, and the lines of those with a symbol and no name. */
function scan(file: string, text: string): { buttons: number; unnamed: string[] } {
    const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    let buttons = 0
    const unnamed: string[] = []
    const visit = (n: ts.Node): void => {
        const open = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null
        if (open && open.tagName.getText() === "button") {
            buttons++
            const named = open.attributes.properties.some(
                (a) => ts.isJsxSpreadAttribute(a) || NAMES.has(a.name.getText())
            )
            const words = ts.isJsxElement(n) && n.children.some(mayShowWords)
            if (!named && !words) {
                const line = src.getLineAndCharacterOfPosition(n.getStart()).line + 1
                unnamed.push(`${file}:${line}`)
            }
        }
        ts.forEachChild(n, visit)
    }
    visit(src)
    return { buttons, unnamed }
}

const flagged = (jsx: string): boolean => scan("x.tsx", `const x = ${jsx}`).unnamed.length > 0

describe("the scanner itself", () => {
    it("flags a button that shows only a symbol or an icon", () => {
        for (const bad of [
            '<button data-tip="Remove"> × </button>',
            "<button>+</button>",
            "<button />",
            '<button><Icon name="x" /></button>',
            '<button><Icon name={open ? "up" : "down"} /></button>',
            '<button>{open ? "▾" : "▸"}</button>',
            '<button>{open && <span className="dot" />}</button>',
            "<button><span>×</span></button>"
        ]) {
            expect(flagged(bad), bad).toBe(true)
        }
    })

    it("leaves alone a button with a name, words, or content it cannot read", () => {
        for (const ok of [
            '<button aria-label="Remove">×</button>',
            '<button aria-labelledby="t">×</button>',
            "<button>Save</button>",
            "<button>Đóng</button>",
            "<button><span>×</span> Close</button>",
            '<button>{saved ? "✓" : "Save"}</button>',
            "<button>{label}</button>",
            "<button><StatusLabel /></button>",
            "<button {...props}>×</button>",
            '<IconButton tip="Remove">×</IconButton>'
        ]) {
            expect(flagged(ok), ok).toBe(false)
        }
    })
})

describe("every symbol-only button in the renderer has a name", () => {
    const results = readdirSync(SRC, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => scan(relative(SRC, join(SRC, f)).split(sep).join("/"), readFileSync(join(SRC, f), "utf8")))

    it("finds the buttons at all", () => {
        expect(results.reduce((n, r) => n + r.buttons, 0)).toBeGreaterThan(100)
    })

    it("has none without an aria-label", () => {
        expect(results.flatMap((r) => r.unnamed)).toEqual([])
    })
})
