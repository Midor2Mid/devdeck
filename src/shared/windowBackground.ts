// The colour the BrowserWindow paints before the renderer's first frame. It
// has to be the theme that is about to paint, or a Washi user gets a dark
// flash on every launch. Main cannot import renderer/themes.ts (it would pull
// the whole theme table into the main bundle), so the three `--bg` values are
// copied here and tests/windowBackground.test.ts holds them equal to the tokens.

/** `--bg` per theme id. Kept equal to THEMES[id].vars["--bg"] by a test. */
export const WINDOW_BG = {
    sumi: "#23211e",
    washi: "#f3efe5",
    slate: "#12151c"
} as const

type ThemeKey = keyof typeof WINDOW_BG

const DEFAULT_THEME: ThemeKey = "slate"
const DEFAULT_DARK: ThemeKey = "sumi"
const LIGHT: ThemeKey = "washi"

function known(id: unknown): id is ThemeKey {
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(WINDOW_BG, id)
}

function dark(id: unknown): id is ThemeKey {
    return known(id) && id !== LIGHT
}

/**
 * The theme a persisted settings.json (anything - it is read before any
 * validation) is about to paint, given the OS scheme. Mirrors the renderer's
 * load path: an unknown theme is the default, and Match system paints Washi
 * when the OS is light and the remembered dark theme (seeded from a dark
 * current theme) when dark.
 */
export function windowTheme(settings: unknown, osDark: boolean): ThemeKey {
    const a =
        settings && typeof settings === "object"
            ? ((settings as { appearance?: unknown }).appearance as Record<string, unknown> | undefined)
            : undefined
    const theme: ThemeKey = a && known(a.theme) ? a.theme : DEFAULT_THEME
    if (a?.matchSystem !== true) return theme
    if (!osDark) return LIGHT
    return dark(a.darkTheme) ? a.darkTheme : dark(theme) ? theme : DEFAULT_DARK
}

/**
 * The window background for a theme the renderer has just painted, or null
 * for anything that is not one of ours (the id arrives over IPC). Used at
 * runtime: launch picked the colour from settings.json, and without this a
 * switch to Washi kept the dark launch colour behind every resize.
 */
export function backgroundForTheme(id: unknown): string | null {
    return known(id) ? WINDOW_BG[id] : null
}

/** The window background for that theme. */
export function windowBackground(settings: unknown, osDark: boolean): string {
    return WINDOW_BG[windowTheme(settings, osDark)]
}

/**
 * Light or dark, for the native title bar at launch. Washi is the one light
 * theme (the same rule as the renderer's `THEMES[id].mode`).
 */
export function windowMode(settings: unknown, osDark: boolean): "dark" | "light" {
    return windowTheme(settings, osDark) === LIGHT ? "light" : "dark"
}
