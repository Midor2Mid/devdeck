import { describe, it, expect } from "vitest"
import ts from "typescript"
import postcss from "postcss"
import { readdirSync, readFileSync } from "node:fs"
import { join, sep } from "node:path"

/**
 * A colour is a theme token, never a literal in a rule or a component.
 *
 * DESIGN.md says so, and it was still cleaned up by hand twice (3969f47, 4ae643a): a literal looks
 * right in the skin it was picked in and wrong in the others, so nobody sees it until they switch.
 *
 * The tokens' own values live in `:root` here and in themes.ts, so both are out of the scan. So
 * are the .ts palettes (projectIdentity, monacoTheme) and the phone pages in src/main, which the
 * renderer's tokens do not reach.
 */
const SRC = join(__dirname, "..", "src", "renderer", "src")

/** `selector { property }` that must stay one colour in every skin. */
const FIXED: Record<string, string> = {
    ".qr { background }": "a phone camera needs dark modules on white, whatever the skin",
    ".browser-stage { background }": "a web page without a background of its own expects white"
}

const NAMED =
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
const LITERAL = /#[0-9a-f]{3,8}(?![\w-])|(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i
const NAME = new RegExp(`(?<![\\w-])(?:${NAMED.split(" ").join("|")})(?![\\w(-])`, "i")

/** Whether a CSS value states a colour. Strings and url()s are blanked: their text is not CSS. */
function statesColour(value: string): boolean {
    const css = value.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"]*"|'[^']*'/g, " ")
    return LITERAL.test(css) || NAME.test(css)
}

function inCss(css: string): string[] {
    const hits: string[] = []
    postcss.parse(css).walkDecls((d) => {
        const rule = d.parent as postcss.Rule
        const selector = rule.type === "rule" ? rule.selector : ""
        if (selector === ":root" && d.prop.startsWith("--")) return
        // Only a mask's alpha is used; #000 there means "opaque", not black.
        if (/^(-webkit-)?mask(-image)?$/.test(d.prop)) return
        if (/^(animation|animation-name|font-family|grid-area|transition-property|will-change)$/.test(d.prop)) return
        if (statesColour(d.value)) hits.push(`${selector.replace(/\s+/g, " ")} { ${d.prop} }`)
    })
    return hits
}

/** Lines where a component states a colour: a string that is one, or that holds a colour function. */
function inComponent(text: string): number[] {
    const src = ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const lines: number[] = []
    const visit = (n: ts.Node): void => {
        const s = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : ""
        if (/^\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$/i.test(s) || /(?<![\w-])(?:rgba?|hsla?|oklch)\(/i.test(s)) {
            lines.push(src.getLineAndCharacterOfPosition(n.getStart()).line + 1)
        }
        ts.forEachChild(n, visit)
    }
    visit(src)
    return lines
}

describe("the scanner itself", () => {
    it("flags a literal colour in a rule, however it is written", () => {
        for (const v of [
            "#fff",
            "1px solid #AABBCC80",
            "rgba(0,0,0,.5)",
            "white",
            "1px solid Red",
            "var(--elev-2, 0 8px 24px rgba(0, 0, 0, 0.5))",
            "color-mix(in srgb, black 10%, var(--bg))",
            "linear-gradient(to right, hsl(20 10% 50%), transparent)"
        ]) {
            expect(inCss(`.a { background: ${v} }`), v).toEqual([".a { background }"])
        }
        expect(inCss("@media print { .a { --mine: #123456 } }")).toEqual([".a { --mine }"])
        expect(inCss(':root { color: #fff } :root[data-style="x"] { --bg: #fff }')).toHaveLength(2)
    })

    it("leaves alone tokens, keywords, masks and text that is not a colour", () => {
        for (const css of [
            ".a { color: var(--accent); background: transparent; border-color: currentColor }",
            ".a { background: color-mix(in srgb, var(--red-ish) 5%, transparent) }",
            ":root { --bg: #23211e }",
            ".a { mask-image: linear-gradient(to right, #000 90%, transparent) }",
            ".a { content: '#fff red'; background: url(#fade) }",
            "/* #fff */ .a { white-space: nowrap }"
        ]) {
            expect(inCss(css), css).toEqual([])
        }
    })

    it("reads components by string, not by comment or issue number", () => {
        expect(inComponent('const a = <i style={{ color: "#fff" }} />')).toEqual([1])
        expect(inComponent("const a = `0 0 4px rgba(${r}, 0, 0, 1)`")).toEqual([1])
        expect(inComponent('// "#fff"\nconst a = "React #185"\nconst b = "var(--accent)"')).toEqual([])
    })
})

describe("colours come from tokens", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).map((f) => f.split(sep).join("/"))
    const read = (f: string): string => readFileSync(join(SRC, f), "utf8")
    const css = files.filter((f) => f.endsWith(".css")).flatMap((f) => inCss(read(f)))
    const components = files.filter((f) => f.endsWith(".tsx"))

    it("no rule states a literal", () => {
        expect(css.filter((h) => !(h in FIXED))).toEqual([])
    })

    it("every exemption is still needed", () => {
        expect(Object.keys(FIXED).filter((h) => !css.includes(h))).toEqual([])
    })

    it("no component states a literal", () => {
        expect(components.length).toBeGreaterThan(50)
        expect(components.flatMap((f) => inComponent(read(f)).map((l) => `${f}:${l}`))).toEqual([])
    })
})
