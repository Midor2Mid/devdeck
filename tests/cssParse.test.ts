import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "fs"
import { join } from "path"
import postcss from "postcss"

// audit2 QA: a merge dropped one `}` in styles.css and it shipped past both
// typecheck and the suite - neither parses CSS - and only the build failed.
// postcss is the parser electron-vite's build uses, so this fails the same way.
const dir = join(__dirname, "../src/renderer/src")
const sheets = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"))

describe("renderer stylesheets parse", () => {
    it("finds the stylesheets", () => {
        expect(sheets).toContain("styles.css")
    })

    for (const f of sheets) {
        it(`${f} parses with balanced blocks`, () => {
            const css = readFileSync(join(dir, f), "utf8")
            expect(() => postcss.parse(css, { from: f })).not.toThrow()
        })
    }

    it("catches the dropped brace that shipped (guards the check itself)", () => {
        expect(() => postcss.parse(".row-inline > input { flex: 1; min-width: 0;\n.a { color: red }")).toThrow(/Unclosed block/)
    })
})
