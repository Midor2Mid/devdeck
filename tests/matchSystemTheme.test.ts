import { describe, it, expect } from "vitest"
import {
    THEMES,
    accentAcross,
    isDarkTheme,
    migrateSystemMatch,
    nextAppearance,
    resolveDarkTheme,
    systemTheme,
    type AppearanceState
} from "../src/renderer/src/themes"

const base: AppearanceState = {
    theme: "slate",
    style: "modern",
    accent: THEMES.slate.accent,
    matchSystem: false,
    darkTheme: "sumi"
}

describe("Match system: defaults and migration", () => {
    it("an existing settings.json without the fields stays off, seeding the dark choice from a dark theme", () => {
        expect(migrateSystemMatch({ theme: "slate" })).toMatchObject({ matchSystem: false, darkTheme: "slate" })
        expect(migrateSystemMatch({ theme: "washi" })).toMatchObject({ matchSystem: false, darkTheme: "sumi" })
        // A saved choice is kept over the current theme.
        expect(migrateSystemMatch({ theme: "slate", darkTheme: "sumi" }).darkTheme).toBe("sumi")
    })

    it("only a literal true turns it on, and Washi cannot be the dark theme", () => {
        expect(migrateSystemMatch({ matchSystem: "yes" }).matchSystem).toBe(false)
        expect(migrateSystemMatch({ matchSystem: true }).matchSystem).toBe(true)
        expect(resolveDarkTheme("washi")).toBe("sumi")
        expect(resolveDarkTheme("slate")).toBe("slate")
        expect(resolveDarkTheme("constructor")).toBe("sumi")
        expect(isDarkTheme("washi")).toBe(false)
    })

    it("systemTheme is Washi when light and the dark choice when dark", () => {
        expect(systemTheme(false, "slate")).toBe("washi")
        expect(systemTheme(true, "slate")).toBe("slate")
    })
})

describe("nextAppearance", () => {
    it("with Match system off, a theme pick behaves as it always did", () => {
        const n = nextAppearance(base, { theme: "washi" }, true)
        expect(n.theme).toBe("washi")
        expect(n.accent).toBe(THEMES.washi.accent)
        expect(n.darkTheme).toBe("sumi") // Washi is not a dark choice
    })

    it("picking a dark theme by hand is remembered as the dark choice", () => {
        const n = nextAppearance({ ...base, theme: "washi" }, { theme: "slate" }, false)
        expect(n.darkTheme).toBe("slate")
        expect(n.theme).toBe("slate")
    })

    it("turning it on lands on the OS's side immediately", () => {
        expect(nextAppearance(base, { matchSystem: true }, false).theme).toBe("washi")
        expect(nextAppearance({ ...base, theme: "washi", accent: THEMES.washi.accent }, { matchSystem: true }, true).theme).toBe("sumi")
    })

    it("turning it on under a dark OS keeps the current dark theme and its accent (QA bug 1)", () => {
        // base is Slate remembering Sumi - the fresh-install shape.
        const n = nextAppearance(base, { matchSystem: true }, true)
        expect(n.theme).toBe("slate")
        expect(n.darkTheme).toBe("slate")
        expect(n.accent).toBe(THEMES.slate.accent)
        const picked = nextAppearance({ ...base, accent: "#123456" }, { matchSystem: true }, true)
        expect(picked.accent).toBe("#123456")
    })

    it("turning it on under a light OS remembers the dark theme it left", () => {
        const n = nextAppearance(base, { matchSystem: true }, false)
        expect(n.darkTheme).toBe("slate")
        expect(nextAppearance(n, {}, true).theme).toBe("slate")
    })

    it("an OS flip (empty patch) follows the scheme only while it is on", () => {
        const on = { ...base, matchSystem: true, theme: "washi" as const, accent: THEMES.washi.accent }
        expect(nextAppearance(on, {}, true).theme).toBe("sumi")
        expect(nextAppearance(on, {}, false).theme).toBe("washi")
        expect(nextAppearance(base, {}, false).theme).toBe("slate")
    })

    it("under Match system, a dark pick while the OS is light changes only which dark", () => {
        const on = { ...base, matchSystem: true, theme: "washi" as const, accent: "#123456" }
        const n = nextAppearance(on, { theme: "slate" }, false)
        expect(n.theme).toBe("washi")
        expect(n.darkTheme).toBe("slate")
        expect(n.accent).toBe("#123456")
    })

    it("an OS-made switch carries a theme-default accent to the new default", () => {
        const on = { ...base, matchSystem: true, theme: "washi" as const, accent: THEMES.washi.accent }
        expect(nextAppearance(on, {}, true).accent).toBe(THEMES.sumi.accent)
    })

    it("an OS-made switch keeps a hand-picked accent", () => {
        const on = { ...base, matchSystem: true, theme: "washi" as const, accent: "#7fa0a0" }
        expect(nextAppearance(on, {}, true).accent).toBe("#7fa0a0")
    })

    it("turning it off leaves the current theme where it is", () => {
        const on = { ...base, matchSystem: true, theme: "washi" as const, accent: THEMES.washi.accent }
        expect(nextAppearance(on, { matchSystem: false }, true).theme).toBe("washi")
    })

    it("accentAcross compares resolved colours", () => {
        expect(accentAcross(THEMES.sumi.accent.toUpperCase(), "sumi", "washi")).toBe(THEMES.washi.accent)
        expect(accentAcross("#010203", "sumi", "washi")).toBe("#010203")
    })
})
