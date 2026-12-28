import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"
import { THEMES, ACCENT_PRESETS } from "../src/renderer/src/themes"
import { monacoRules, monacoThemeData } from "../src/renderer/src/monacoTheme"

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
            for (const r of rules) {
                expect(palette.has(r.foreground!.toLowerCase()), `${r.token} ${r.foreground}`).toBe(true)
            }
        })

        it(`${t.id}: no syntax colour is the accent - the cursor is the editor's one spend`, () => {
            const accent = t.accent.replace("#", "").toLowerCase()
            const data = monacoThemeData(t)
            const spent = data.rules.filter((r) => r.foreground?.toLowerCase() === accent).map((r) => r.token)
            expect(spent).toEqual([])
            const brackets = Object.entries(data.colors).filter(
                ([k, c]) => k.startsWith("editorBracketHighlight") && c.toLowerCase() === t.accent
            )
            expect(brackets).toEqual([])
            expect(data.colors["editorCursor.foreground"]).toBe(t.accent)
        })

        it(`${t.id}: the cursor follows a picked accent, and an unparseable one falls back`, () => {
            const other = ACCENT_PRESETS[t.mode][2]
            expect(monacoThemeData(t, other).colors["editorCursor.foreground"]).toBe(other)
            expect(monacoThemeData(t, "not a colour").colors["editorCursor.foreground"]).toBe(t.accent)
        })
    }
})
