import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FEATURE_AREAS, renderFeatures } from "../src/main/devdeckFeatures"
import { DEVDECK_FEATURES } from "../src/main/ideasPrompts"

/**
 * The Ideas report is told what DevDeck already has. That list went stale in
 * silence (no toasts, no Board auto-start, no Browser, no pipelines, no
 * worktrees, wrong theme count), so the report proposed shipped work as new.
 * This reads the three places a surface is born - deck/main views, command
 * palette groups, Settings sections - out of the renderer source and fails when
 * one is in no FeatureArea, or when an area names one that no longer exists.
 * It checks surfaces, not the prose about behaviour; see devdeckFeatures.ts.
 */
const R = join(__dirname, "..", "src", "renderer", "src")
const read = (rel: string): string => readFileSync(join(R, rel), "utf8")

function mainViews(): string[] {
    const m = /export type MainView = ([^\n]+)/.exec(read("store.ts"))
    expect(m, "MainView union moved").not.toBeNull()
    return [...m![1].matchAll(/"([a-z]+)"/g)].map((x) => x[1])
}
function paletteGroups(): string[] {
    const t = read("components/CommandPalette.tsx")
    const out = new Set<string>()
    for (const m of t.matchAll(/section: "([^"]+)"/g)) out.add(m[1])
    for (const m of t.matchAll(/\{ label: "([^"]+)", rows:/g)) out.add(m[1])
    return [...out]
}
function settingsSections(): string[] {
    // The nav's list moved out of SettingsModal so the palette can read it too.
    const t = read("settingsIndex.ts")
    const a = t.indexOf("const SECTIONS")
    expect(a, "SECTIONS moved").toBeGreaterThan(-1)
    const body = t.slice(a, t.indexOf("\n]", a))
    return [...body.matchAll(/\{ key: "([a-z]+)"/g)].map((x) => x[1])
}

const covered = (k: "views" | "palette" | "settings"): Set<string> =>
    new Set(FEATURE_AREAS.flatMap((a) => a.covers[k] ?? []))

const KINDS: { kind: "views" | "palette" | "settings"; found: () => string[] }[] = [
    { kind: "views", found: mainViews },
    { kind: "palette", found: paletteGroups },
    { kind: "settings", found: settingsSections }
]

describe("DEVDECK_FEATURES stays true to the code", () => {
    for (const { kind, found } of KINDS) {
        it(`names every ${kind} that exists in code`, () => {
            const have = found()
            expect(have.length).toBeGreaterThan(0)
            const c = covered(kind)
            expect(have.filter((x) => !c.has(x)), `in code but in no FeatureArea (${kind})`).toEqual([])
        })
        it(`names no ${kind} that is gone from code`, () => {
            const have = new Set(found())
            expect([...covered(kind)].filter((x) => !have.has(x)), `in a FeatureArea but not in code (${kind})`).toEqual([])
        })
    }

    it("the exported prompt text is the rendered areas", () => {
        expect(DEVDECK_FEATURES).toBe(renderFeatures())
        for (const a of FEATURE_AREAS) expect(DEVDECK_FEATURES).toContain(a.text)
    })

    it("the guard itself bites: a list missing a surface is reported", () => {
        const without = FEATURE_AREAS.filter((a) => !(a.covers.views ?? []).includes("browser"))
        const c = new Set(without.flatMap((a) => a.covers.views ?? []))
        expect(mainViews().filter((v) => !c.has(v))).toEqual(["browser"])
    })

    it("states the shipped things the old list omitted, and the real theme count", () => {
        for (const w of ["toast", "desktop notifications", "auto-starts", "Browser preview", "pipelines", "worktree"]) {
            expect(DEVDECK_FEATURES.toLowerCase()).toContain(w.toLowerCase())
        }
        expect(DEVDECK_FEATURES).toContain("three colour themes")
        expect(/export type ThemeId = ("[a-z]+"( \| )?)+/.exec(read("themes.ts"))![0].match(/"/g)!.length / 2).toBe(3)
    })
})
