import { describe, it, expect } from "vitest"
import { WINDOW_BG, backgroundForTheme, windowBackground, windowMode } from "../src/shared/windowBackground"
import { THEMES, DEFAULT_THEME_ID, type ThemeId } from "../src/renderer/src/themes"

describe("windowBackground", () => {
    it("holds the same --bg as every theme token, and covers every theme", () => {
        expect(Object.keys(WINDOW_BG).sort()).toEqual(Object.keys(THEMES).sort())
        for (const id of Object.keys(THEMES) as ThemeId[]) {
            expect(WINDOW_BG[id as keyof typeof WINDOW_BG]).toBe(THEMES[id].vars["--bg"])
        }
    })

    it("paints the saved theme, or the default when there is none or it is unknown", () => {
        expect(windowBackground({ appearance: { theme: "washi" } }, true)).toBe(WINDOW_BG.washi)
        expect(windowBackground({ appearance: { theme: "sumi" } }, false)).toBe(WINDOW_BG.sumi)
        expect(windowBackground(null, false)).toBe(THEMES[DEFAULT_THEME_ID].vars["--bg"])
        expect(windowBackground({ appearance: { theme: "bauhaus" } }, false)).toBe(THEMES[DEFAULT_THEME_ID].vars["--bg"])
        expect(windowBackground("garbage", true)).toBe(THEMES[DEFAULT_THEME_ID].vars["--bg"])
    })

    it("with Match system on, follows the OS: Washi when light, the dark choice when dark", () => {
        const on = { appearance: { theme: "sumi", matchSystem: true, darkTheme: "slate" } }
        expect(windowBackground(on, false)).toBe(WINDOW_BG.washi)
        expect(windowBackground(on, true)).toBe(WINDOW_BG.slate)
    })

    it("with no saved dark choice, a dark current theme is the dark side; Washi falls back to Sumi", () => {
        expect(windowBackground({ appearance: { theme: "slate", matchSystem: true } }, true)).toBe(WINDOW_BG.slate)
        expect(windowBackground({ appearance: { theme: "washi", matchSystem: true } }, true)).toBe(WINDOW_BG.sumi)
        expect(windowBackground({ appearance: { theme: "washi", matchSystem: true, darkTheme: "washi" } }, true)).toBe(
            WINDOW_BG.sumi
        )
    })

    it("only a literal true turns Match system on", () => {
        expect(windowBackground({ appearance: { theme: "slate", matchSystem: "yes" } }, false)).toBe(WINDOW_BG.slate)
    })
})

describe("windowMode (the title bar at launch)", () => {
    it("is light only for the theme about to paint Washi, and agrees with THEMES[id].mode", () => {
        expect(windowMode({ appearance: { theme: "washi" } }, true)).toBe("light")
        expect(windowMode({ appearance: { theme: "sumi" } }, false)).toBe("dark")
        expect(windowMode(null, false)).toBe(THEMES[DEFAULT_THEME_ID].mode)
        const on = { appearance: { theme: "sumi", matchSystem: true } }
        expect(windowMode(on, false)).toBe("light")
        expect(windowMode(on, true)).toBe("dark")
        for (const id of Object.keys(THEMES) as ThemeId[]) {
            expect(windowMode({ appearance: { theme: id } }, false)).toBe(THEMES[id].mode)
        }
    })
})

describe("backgroundForTheme", () => {
    it("gives each painted theme its own --bg", () => {
        for (const id of Object.keys(THEMES)) expect(backgroundForTheme(id)).toBe(THEMES[id as ThemeId].vars["--bg"])
    })
    it("refuses anything that is not a theme id", () => {
        for (const bad of [undefined, null, "", "bauhaus", "__proto__", "toString", 3, {}]) expect(backgroundForTheme(bad)).toBeNull()
    })
})
