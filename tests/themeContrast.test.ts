import { describe, it, expect } from "vitest"
import {
    THEMES,
    ACCENT_PRESETS,
    accentAcross,
    contrast,
    deriveAccentVars,
    migrateAppearance,
    xtermThemeFor,
    accentPresetName,
    ACCENT_PRESET_NAMES,
    type Theme
} from "../src/renderer/src/themes"
import { PALETTE } from "../src/renderer/src/projectIdentity"

// The floors every skin is held to, on BOTH grounds rows sit on (--bg for the
// chrome, --bg-2 for content and modals). Measuring on --bg alone is how
// Washi shipped a 2.79:1 --border-strong while its comment said 3.05.
// Each check collects every failure before asserting, so a regression prints
// the whole table of what broke rather than the first pair.

const TEXT = 4.5
const MARK = 3
/** The smallest surface step the system relies on (themes.ts MIN_STEP). */
const STEP = 1.05
/** OKLab distance x100. ~2 is just noticeable; the accent must be clearly not a state colour. */
const MIN_DE = 6

const r2 = (n: number) => Math.round(n * 100) / 100

function rgb(hex: string): number[] {
    const n = parseInt(hex.replace("#", ""), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** `color-mix(in srgb, a p, b)` - how styles.css derives --border-strong for the dark themes. */
function mix(a: string, b: string, p: number): string {
    const A = rgb(a)
    const B = rgb(b)
    return "#" + A.map((c, i) => Math.round(c * p + B[i] * (1 - p)).toString(16).padStart(2, "0")).join("")
}

/** OKLab (Ottosson), for telling hues apart - WCAG contrast is blind to hue. */
function oklab(hex: string): number[] {
    const [r, g, b] = rgb(hex).map((c) => {
        const s = c / 255
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    })
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    ]
}
function deltaE(a: string, b: string): number {
    const A = oklab(a)
    const B = oklab(b)
    return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2])
}

function borderStrong(t: Theme): string {
    return t.vars["--border-strong"] ?? mix(t.vars["--border"], t.vars["--text"], 0.65)
}

/** Every accent a theme can paint from the shipped UI: its default, plus its mode's presets. */
function accentsFor(t: Theme): string[] {
    return [t.accent, ...ACCENT_PRESETS[t.mode].filter((c) => c !== t.accent)]
}

const GROUNDS = ["--bg", "--bg-2"] as const

describe("every theme x accent holds the contrast floors on --bg and --bg-2", () => {
    for (const t of Object.values(THEMES)) {
        const v = t.vars
        it(`${t.id}: text inks >= ${TEXT}:1`, () => {
            const inks: Record<string, string> = {
                "--text": v["--text"],
                "--muted": v["--muted"],
                "--faint": v["--faint"],
                "--ok-ink": v["--ok-ink"] ?? v["--ok"],
                "--clay-ink": v["--clay-ink"] ?? v["--clay"],
                "--danger-ink": v["--danger-ink"] ?? v["--danger"]
            }
            const bad: string[] = []
            for (const g of GROUNDS)
                for (const [k, c] of Object.entries(inks)) {
                    const r = contrast(c, v[g])
                    if (r < TEXT) bad.push(`${k} ${c} on ${g} = ${r2(r)}`)
                }
            expect(bad).toEqual([])
        })

        it(`${t.id}: marks >= ${MARK}:1`, () => {
            const marks: Record<string, string> = {
                "--ok": v["--ok"],
                "--moss": v["--moss"],
                "--clay": v["--clay"],
                "--danger": v["--danger"],
                "--border-strong": borderStrong(t)
            }
            const bad: string[] = []
            for (const g of GROUNDS)
                for (const [k, c] of Object.entries(marks)) {
                    const r = contrast(c, v[g])
                    if (r < MARK) bad.push(`${k} ${c} on ${g} = ${r2(r)}`)
                }
            expect(bad).toEqual([])
        })

        it(`${t.id}: --on-danger labels the danger fill`, () => {
            expect(contrast(v["--on-danger"], v["--danger"])).toBeGreaterThanOrEqual(TEXT)
        })

        it(`${t.id}: --muted is a visible step above --faint, and the planes step apart`, () => {
            for (const g of GROUNDS) expect(contrast(v["--muted"], v[g])).toBeGreaterThan(contrast(v["--faint"], v[g]))
            expect(contrast(v["--bg"], v["--bg-2"])).toBeGreaterThanOrEqual(STEP)
            // The terminal well against the chrome around it - Slate's was 1.013.
            expect(contrast(v["--bg"], v["--bg-3"])).toBeGreaterThanOrEqual(STEP)
        })

        it(`${t.id}: the default accent and every ${t.mode} preset`, () => {
            const bad: string[] = []
            for (const ac of accentsFor(t)) {
                const d = deriveAccentVars(ac, v["--bg"])
                for (const g of GROUNDS) {
                    // The accent is a mark (stripe, ring) AND tier-3 ink (the
                    // attention chip's text), so it is held to the text floor.
                    const ink = contrast(ac, v[g])
                    if (ink < TEXT) bad.push(`accent ${ac} on ${g} = ${r2(ink)}`)
                    const soft = contrast(d["--accent-soft"], v[g])
                    if (soft < TEXT) bad.push(`accent-soft of ${ac} on ${g} = ${r2(soft)}`)
                }
                for (const fill of [ac, d["--accent-lift"]]) {
                    const label = contrast(d["--on-accent"], fill)
                    if (label < TEXT) bad.push(`on-accent on ${fill} (from ${ac}) = ${r2(label)}`)
                }
                // One accent: it must never read as success, agent or destructive.
                for (const k of ["--ok", "--clay", "--danger"]) {
                    const de = deltaE(ac, v[k])
                    if (de < MIN_DE) bad.push(`accent ${ac} vs ${k} ${v[k]}: dE ${r2(de)}`)
                }
            }
            expect(bad).toEqual([])
        })
    }
})

describe("terminal palettes", () => {
    const NORMAL = ["red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const
    const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

    for (const t of Object.values(THEMES)) {
        const x = t.xterm
        it(`${t.id}: every ANSI ink reads on the terminal ground`, () => {
            const bad: string[] = []
            for (const n of NORMAL) {
                for (const k of [n, "bright" + cap(n)] as const) {
                    const c = x[k as keyof typeof x]
                    const r = contrast(c, x.background)
                    if (r < TEXT) bad.push(`${k} ${c} = ${r2(r)}`)
                }
                // "Bright" must never be fainter than normal - Washi's brights
                // used to be lighter than its normals, on paper.
                const bright = x[("bright" + cap(n)) as keyof typeof x]
                if (contrast(bright, x.background) < contrast(x[n], x.background) - 0.05)
                    bad.push(`bright${cap(n)} is fainter than ${n}`)
            }
            // brightBlack is dim by design, but PSReadLine paints parameters in it.
            const bb = contrast(x.brightBlack, x.background)
            if (bb < MARK) bad.push(`brightBlack ${x.brightBlack} = ${r2(bb)}`)
            expect(bad).toEqual([])
        })

        it(`${t.id}: ANSI yellow is not the accent - a warning must not read as the one accent`, () => {
            // Slate's yellow WAS its accent (#ffa94d), so every npm and git
            // warning, and every number and bracket in the editor, painted it.
            const bad: string[] = []
            for (const k of ["yellow", "brightYellow"] as const) {
                const de = deltaE(t.accent, x[k])
                if (de < MIN_DE) bad.push(`accent ${t.accent} vs ${k} ${x[k]}: dE ${r2(de)}`)
            }
            expect(bad).toEqual([])
        })

        it(`${t.id}: the cursor follows the resolved accent and its glyph reads on it`, () => {
            for (const ac of accentsFor(t)) {
                const xt = xtermThemeFor(t, ac)
                expect(xt.cursor).toBe(ac)
                expect(contrast(xt.cursorAccent, ac)).toBeGreaterThanOrEqual(TEXT)
                // Nothing else in the palette moves with the accent.
                expect({ ...xt, cursor: x.cursor, cursorAccent: x.cursorAccent }).toEqual(x)
            }
            expect(xtermThemeFor(t).cursor).toBe(t.accent)
            expect(xtermThemeFor(t, "nope").cursor).toBe(t.accent)
        })

        it(`${t.id}: a dead pane's cursor is the ground, not a live accent block`, () => {
            const xt = xtermThemeFor(t, undefined, true)
            expect(xt.cursor).toBe(t.xterm.background)
            expect(xt.cursor).not.toBe(t.accent)
        })

        it(`${t.id}: the terminal ground is --bg-3, so the well and the pane agree`, () => {
            expect(x.background).toBe(t.vars["--bg-3"])
        })

        it(`${t.id}: a selection (and so a find hit) is visible and keeps its text legible`, () => {
            // xterm's DOM renderer paints selectionBackground opaque.
            expect(contrast(x.selectionBackground, x.background)).toBeGreaterThanOrEqual(1.5)
            expect(contrast(x.foreground, x.selectionBackground)).toBeGreaterThanOrEqual(7)
        })
    }
})

describe("accent presets", () => {
    it("each has a name a person would say, index-aligned with the colours", () => {
        for (const mode of ["dark", "light"] as const) {
            expect(ACCENT_PRESET_NAMES[mode].length).toBe(ACCENT_PRESETS[mode].length)
            expect(new Set(ACCENT_PRESET_NAMES[mode]).size).toBe(ACCENT_PRESETS[mode].length)
        }
        expect(accentPresetName("dark", "#5fb3ff")).toBe("sky")
        expect(accentPresetName("light", "#9C5520")).toBe("copper")
        expect(accentPresetName("dark", "#123456")).toBeUndefined()
    })

    it("are index-aligned across modes, so a preset can follow a light/dark switch", () => {
        expect(ACCENT_PRESETS.dark.length).toBe(ACCENT_PRESETS.light.length)
    })

    it("lead with the default of the default theme in each mode", () => {
        expect(ACCENT_PRESETS.dark[0]).toBe(THEMES.slate.accent)
        expect(ACCENT_PRESETS.light[0]).toBe(THEMES.washi.accent)
    })
})

describe("carrying an accent across the audit-2 palette change", () => {
    it("moves a retired default to the theme's new default", () => {
        const cases = [
            ["slate", "#eba65c"],
            ["sumi", "#B8895C"],
            ["washi", "#b07a4a"]
        ] as const
        for (const [theme, old] of cases) {
            const got = migrateAppearance({ theme, style: "modern" as const, accent: old })
            expect(got.accent).toBe(THEMES[theme].accent)
        }
    })

    it("keeps a picked accent, including another theme's retired default", () => {
        expect(migrateAppearance({ theme: "slate", style: "modern", accent: "#123456" }).accent).toBe("#123456")
        expect(migrateAppearance({ theme: "slate", style: "modern", accent: "#b8895c" }).accent).toBe("#b8895c")
    })

    it("lets a preset follow an OS light/dark switch to its partner", () => {
        for (let i = 0; i < ACCENT_PRESETS.dark.length; i++) {
            if (ACCENT_PRESETS.dark[i] === THEMES.slate.accent) continue
            expect(accentAcross(ACCENT_PRESETS.dark[i], "slate", "washi")).toBe(ACCENT_PRESETS.light[i])
            expect(accentAcross(ACCENT_PRESETS.light[i], "washi", "sumi")).toBe(ACCENT_PRESETS.dark[i])
        }
        // Dark to dark keeps it: it already holds the floors on both dark themes.
        expect(accentAcross("#5fb3ff", "slate", "sumi")).toBe("#5fb3ff")
        // A hand-typed colour is a choice and stays.
        expect(accentAcross("#123456", "slate", "washi")).toBe("#123456")
    })
})

// The project chip is theme-independent (projectIdentity.ts) and carries its own
// contrast, so it is held here rather than per theme: a 10px monogram is text.
describe("project chip palette", () => {
    it("every chip's monogram is >= 4.5:1 on its own tile", () => {
        const fails = Object.entries(PALETTE)
            .map(([k, { bg, fg }]) => [k, r2(contrast(fg, bg))] as const)
            .filter(([, c]) => c < TEXT)
        expect(fails).toEqual([])
    })
})
