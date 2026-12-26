import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"
import { THEMES } from "../src/renderer/src/themes"
import { monacoRules } from "../src/renderer/src/monacoTheme"

// Every token Monaco's own vs / vs-dark / hc-black themes colour. With
// `inherit: true` any of them we leave out paints Monaco's literal, not ours.
const base = readFileSync(join(__dirname, "../node_modules/monaco-editor/esm/vs/editor/standalone/common/themes.js"), "utf8")
const BASE_TOKENS = [...new Set([...base.matchAll(/token: '([^']*)', foreground:/g)].map((m) => m[1]))]

describe("monaco themes", () => {
    it("gives every app theme its own Monaco theme id", () => {
        const ids = Object.values(THEMES).map((t) => t.monacoId)
        expect(new Set(ids).size).toBe(ids.length)
        expect(THEMES.slate.monacoId).toBe("devdeck-slate")
    })

    it("found Monaco's base token list (guards the parse above)", () => {
        expect(BASE_TOKENS).toContain("attribute.value.number.css")
        expect(BASE_TOKENS.length).toBeGreaterThan(40)
    })

    for (const t of Object.values(THEMES)) {
        it(`${t.id}: overrides every token Monaco's base themes colour, from the palette`, () => {
            const rules = monacoRules(t)
            const covered = new Set(rules.map((r) => r.token))
            // sql/swift/pug-only tokens included: a missing one is a skin leak.
            expect(BASE_TOKENS.filter((tok) => !covered.has(tok))).toEqual([])
            const palette = new Set(
                [...Object.values(t.vars), ...Object.values(t.xterm)]
                    .filter((c) => typeof c === "string" && c.startsWith("#"))
                    .map((c) => c.replace("#", "").toLowerCase())
            )
            const fn = rules.find((r) => r.token === "function")
            for (const r of rules) {
                if (r === fn) continue // derived accent-soft, not a literal
                expect(palette.has(r.foreground!.toLowerCase()), `${r.token} ${r.foreground}`).toBe(true)
            }
        })
    }
})
