import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { savedAccent, THEMES } from "../src/renderer/src/themes"

const css = readFileSync(fileURLToPath(new URL("../src/renderer/src/styles.css", import.meta.url)), "utf8")
/** The declarations of the first rule whose selector line is exactly `selector {`. */
function rule(selector: string): string {
    const at = css.indexOf("\n" + selector + " {")
    expect(at, selector).toBeGreaterThan(-1)
    return css.slice(at, css.indexOf("}", at))
}

describe("savedAccent - a profile with no accent takes its own theme's", () => {
    it("Sumi without an accent is Sumi's accent, not Slate's", () => {
        expect(savedAccent({ theme: "sumi" })).toBe(THEMES.sumi.accent)
        expect(savedAccent({ theme: "washi" })).toBe(THEMES.washi.accent)
        expect(THEMES.sumi.accent).not.toBe(THEMES.slate.accent)
    })
    it("keeps a saved accent, and falls back to the default theme when nothing is named", () => {
        expect(savedAccent({ theme: "sumi", accent: "#123456" })).toBe("#123456")
        expect(savedAccent(undefined)).toBe(THEMES.slate.accent)
        expect(savedAccent({ theme: "zen" })).toBe(THEMES.slate.accent)
    })
})

describe("accent spends cut in ux 2026-12-30", () => {
    it("a toast's frame is not the accent, and its radius is the style's", () => {
        const toast = rule(".toast")
        expect(toast).not.toContain("var(--accent)")
        expect(toast).toContain("border: 1px solid var(--border-strong)")
        expect(toast).toContain("border-radius: var(--radius)")
    })
    it("a focused accent fill is ringed in --text, not in its own colour", () => {
        expect(css).toMatch(/button\.accent:focus-visible,\s*\.ov-approve-yes:focus-visible\s*\{\s*outline-color: var\(--text\);/)
    })
})
