import { normalizeFamily, type InstalledFonts } from "../../shared/fontNames"

/**
 * What the note under Settings > Terminal > Font family says about the stack
 * the user typed. Pure, so every state is pinned by a test without a renderer.
 *
 * The stack is a CSS `font-family` list, and the terminal falls back through it
 * without a word - type a font you do not have and xterm silently draws the
 * next one. This module turns "which of these does Windows have" (main, from
 * the registry) into one sentence. A missing font is a fact, not a warning:
 * nothing has failed, the terminal is using another font.
 */

/** One entry of a font-family list. `generic` only when written unquoted. */
export interface FamilyEntry {
    name: string
    generic: boolean
}

/**
 * CSS generic families. Only an UNQUOTED keyword is generic: `"monospace"` in
 * quotes is a family literally named monospace, per the CSS Fonts spec.
 */
const GENERIC = new Set([
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong"
])

/**
 * Split a `font-family` value into its entries. Commas inside quotes do not
 * split; an unquoted name's internal whitespace collapses to one space (CSS
 * reads `Fira   Code` as `Fira Code`); an unterminated quote runs to the end;
 * empty entries are dropped.
 */
export function parseFontFamilyList(css: string): FamilyEntry[] {
    const out: FamilyEntry[] = []
    let i = 0
    const n = css.length
    while (i < n) {
        while (i < n && /[\s,]/.test(css[i])) i++
        if (i >= n) break
        const q = css[i]
        if (q === '"' || q === "'") {
            let name = ""
            i++
            while (i < n && css[i] !== q) {
                // A backslash escapes the next character, as in any CSS string.
                if (css[i] === "\\" && i + 1 < n) i++
                name += css[i++]
            }
            i++
            // Anything between the closing quote and the next comma is junk
            // CSS would reject; skip it rather than glue it onto the name.
            while (i < n && css[i] !== ",") i++
            if (name.trim()) out.push({ name: name.trim(), generic: false })
            continue
        }
        let raw = ""
        while (i < n && css[i] !== ",") raw += css[i++]
        const name = raw.trim().replace(/\s+/g, " ")
        if (name) out.push({ name, generic: GENERIC.has(name.toLowerCase()) })
    }
    return out
}

/** The note's content, as structure: the component decides markup, not words. */
export type FontNote =
    | { kind: "unknown"; reason: "platform" | "unreadable" }
    /** Only generic families were typed: there is nothing to look up. */
    | { kind: "generic-only"; generic: string }
    /**
     * Every named family is installed. `uses` is the entry that draws - the
     * first in list order, which may be a generic typed ahead of the names
     * (`monospace, Consolas` draws monospace) - and `count` how many were named.
     */
    | { kind: "all-installed"; uses: FamilyEntry; count: number }
    /**
     * Some named family is missing. `uses` is the entry that will draw - the
     * first, in list order, that is generic or installed - or null when none
     * is (the browser's default font). `fallsBack` is whether an earlier entry
     * was skipped to reach it, i.e. whether the missing font is the one that
     * would otherwise have been used.
     */
    | { kind: "missing"; missing: string[]; uses: FamilyEntry | null; fallsBack: boolean }

/**
 * Judge a typed stack against what main reported. `undefined` (not answered
 * yet) is the caller's business: it renders nothing rather than a guess.
 */
export function fontNote(css: string, installed: InstalledFonts): FontNote | null {
    const entries = parseFontFamilyList(css)
    if (entries.length === 0) return null
    const named = entries.filter((e) => !e.generic)
    const generics = entries.filter((e) => e.generic)
    if (named.length === 0) return { kind: "generic-only", generic: generics[0].name }
    if (installed.state === "unknown") return { kind: "unknown", reason: installed.reason }
    const have = new Set(installed.families.map(normalizeFamily))
    const isIn = (e: FamilyEntry): boolean => have.has(normalizeFamily(e.name))
    const missing = named.filter((e) => !isIn(e)).map((e) => e.name)
    // The first entry in list order that will actually draw: a generic before
    // an installed name wins, because the browser stops at the first match.
    const at = entries.findIndex((e) => e.generic || isIn(e))
    if (missing.length === 0) return { kind: "all-installed", uses: entries[at], count: named.length }
    return { kind: "missing", missing, uses: at >= 0 ? entries[at] : null, fallsBack: at !== 0 }
}
