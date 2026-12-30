// Theme system: each theme is a full palette of the app's CSS custom properties
// plus matching terminal (xterm) and editor (Monaco) colors. All wabi-sabi.

export type ThemeId = "sumi" | "washi" | "slate"

export interface XtermTheme {
    background: string
    foreground: string
    cursor: string
    cursorAccent: string
    selectionBackground: string
    black: string
    brightBlack: string
    red: string
    brightRed: string
    green: string
    brightGreen: string
    yellow: string
    brightYellow: string
    blue: string
    brightBlue: string
    magenta: string
    brightMagenta: string
    cyan: string
    brightCyan: string
    white: string
    brightWhite: string
}

export interface Theme {
    id: ThemeId
    label: string
    mode: "dark" | "light"
    accent: string
    /**
     * The theme's literal palette. It deliberately does **not** declare
     * `--accent-soft`, `--accent-lift` or `--on-accent`: those three are
     * functions of whichever accent is actually resolved (a user can pick
     * their own), so `deriveAccentVars` below owns them and nothing here may
     * state a second value for them. A literal that `applyTheme` overwrites is
     * a number future work will measure against and the app will never paint.
     */
    vars: Record<string, string>
    xterm: XtermTheme
    monacoId: string
    /** xterm line spacing - higher = airier. */
    termLineHeight: number
}

// Density/typography vars. Every theme is compact since the 3-theme cut
// (DESIGN.md: Zen, the airy one, was removed 2026-09-04).
const COMPACT = {
    "--radius": "7px",
    "--row-py": "7px",
    "--brand-weight": "500",
    "--brand-spacing": "1.5px"
}

// The palettes below are the audit-2 "brighter" set (.superpowers/loop/audit2-visual.md).
// Held to, and asserted by tests/themeContrast.test.ts for every theme and every
// accent preset: each text token >= 4.5:1 and each mark (accent, ok, clay,
// danger, --border-strong) >= 3:1 on BOTH --bg and --bg-2, the two grounds rows
// actually sit on. Measuring on --bg alone is how Washi shipped a 2.79:1 border.
const SUMI_VARS = {
    "--bg": "#23211e",
    "--bg-2": "#2a2825",
    "--bg-3": "#1b1a18",
    "--panel": "#272522",
    "--border": "#3d3933",
    "--border-soft": "#322f2a",
    "--text": "#efe8da",
    "--muted": "#b0a797",
    "--faint": "#9c9586",
    // Brighter and warmer than the old #b8895c, which sat at dE 2.2 from
    // --clay: an agent badge read as an accent spend. Clay now separates by
    // lightness (a pale terracotta) as well as hue.
    "--accent": "#d0965a",
    "--moss": "#9db36e",
    "--clay": "#e9af90",
    "--ok": "#9db36e",
    // Clears 4.5:1 as text on both grounds, so no separate --danger-ink.
    "--danger": "#e07a68",
    "--on-danger": "#14110d",
    "--elev-1": "0 1px 2px rgba(0,0,0,.24), 0 1px 1px rgba(0,0,0,.16)",
    "--elev-2": "0 4px 12px -2px rgba(0,0,0,.30), 0 2px 4px rgba(0,0,0,.20)",
    "--elev-3": "0 18px 48px -12px rgba(0,0,0,.55), 0 6px 16px rgba(0,0,0,.30)"
}

const WASHI_VARS = {
    // Plane order: the content plane (--bg-2) is the BRIGHTEST surface and
    // the chrome (topbar, deck on --bg) is the toned one - paper on a desk.
    // It used to be the other way round, which made the main surface the
    // dimmest thing on screen.
    "--bg": "#f3efe5",
    "--bg-2": "#fbf9f3",
    "--bg-3": "#fffefa",
    "--panel": "#fbf9f3",
    "--border": "#dfd6c4",
    "--border-soft": "#e9e2d3",
    // The :root derivation (border 65% + text 35%) is asymmetric across modes:
    // mixing toward a dark text on a light ground gains far less contrast than
    // mixing toward light text on a dark one, so Washi states its own value.
    "--border-strong": "#8a8172",
    "--text": "#2b261f",
    "--muted": "#585144",
    "--faint": "#655d50",
    // A deep copper that carries a LIGHT label. A light-theme accent cannot be
    // both a 3:1 mark on paper and a fill under dark ink without landing in the
    // ink crossover band; the old #b07a4a managed neither (2.92:1 on --bg-2).
    "--accent": "#9c5520",
    "--moss": "#6c8733",
    "--clay": "#a87b5d",
    "--ok": "#6c8733",
    "--danger": "#bc452b",
    // Text inks for the hues whose fill is under 4.5:1 as text on paper.
    "--ok-ink": "#55692a",
    "--clay-ink": "#86593f",
    "--danger-ink": "#a8402a",
    "--on-danger": "#f6f6f4",
    // The same warm base as the --elev-* set: the :root near-black wash turned
    // the cream window mud-brown behind every modal.
    "--scrim": "rgba(60, 50, 35, 0.32)",
    "--elev-1": "0 1px 2px rgba(60,50,35,.10), 0 1px 1px rgba(60,50,35,.06)",
    "--elev-2": "0 4px 12px -2px rgba(60,50,35,.14), 0 2px 4px rgba(60,50,35,.10)",
    "--elev-3": "0 18px 48px -12px rgba(60,50,35,.20), 0 6px 16px rgba(60,50,35,.12)"
}

// Cool slate - modern neutral ground keeping the warm amber accent. Lifted off
// near-black (#0c0e13) so the terminal well (--bg-3) is a visible step below
// the ground instead of 1.01:1, and the window stops reading as one slab.
const SLATE_VARS = {
    "--bg": "#12151c",
    "--bg-2": "#191d26",
    "--bg-3": "#0c0f14",
    "--panel": "#191d26",
    "--border": "#2c3240",
    "--border-soft": "#232834",
    "--text": "#eef1f7",
    "--muted": "#a8b0c1",
    "--faint": "#878fa0",
    "--accent": "#ffa94d",
    "--moss": "#4fdc95",
    // A desaturated clay for agent badges, distinct from the amber accent so
    // "agent" doesn't read as a second accent instance.
    "--clay": "#c9987d",
    "--ok": "#4fdc95",
    "--danger": "#ff7b6b",
    "--on-danger": "#14110d",
    "--elev-1": "0 1px 2px rgba(0,0,0,.24), 0 1px 1px rgba(0,0,0,.16)",
    "--elev-2": "0 4px 12px -2px rgba(0,0,0,.30), 0 2px 4px rgba(0,0,0,.20)",
    "--elev-3": "0 18px 48px -12px rgba(0,0,0,.55), 0 6px 16px rgba(0,0,0,.30)"
}

export const THEMES: Record<ThemeId, Theme> = {
    sumi: {
        id: "sumi",
        label: "Sumi (dark)",
        mode: "dark",
        accent: "#d0965a",
        vars: { ...SUMI_VARS, ...COMPACT },
        monacoId: "devdeck-sumi",
        termLineHeight: 1.0,
        xterm: {
            background: "#1b1a18",
            foreground: "#efe8da",
            cursor: "#d0965a",
            cursorAccent: "#1b1a18",
            selectionBackground: "#4a443c",
            black: "#1b1a18",
            // brightBlack is meant to be dim, but PSReadLine paints parameters
            // in it: 3.75:1, up from 2.68.
            brightBlack: "#7a7468",
            red: "#e07a68",
            brightRed: "#ef9483",
            green: "#9db36e",
            brightGreen: "#b6c98a",
            yellow: "#dcb465",
            brightYellow: "#e9c987",
            blue: "#82a2cf",
            brightBlue: "#a0bbe0",
            magenta: "#c194c4",
            brightMagenta: "#d4afd5",
            cyan: "#7fb8b3",
            brightCyan: "#9fcdc8",
            white: "#efe8da",
            brightWhite: "#f7f2e8"
        }
    },
    washi: {
        id: "washi",
        label: "Washi (light)",
        mode: "light",
        accent: "#9c5520",
        vars: { ...WASHI_VARS, ...COMPACT },
        monacoId: "devdeck-washi",
        termLineHeight: 1.0,
        xterm: {
            background: "#fffefa",
            foreground: "#2b261f",
            cursor: "#9c5520",
            cursorAccent: "#fffefa",
            // A copper tint at 1.6:1 on the ground: the old #e3dac8 was ~1.3:1
            // and a selected word (or a find hit) was hard to see.
            selectionBackground: "#e6c6a3",
            black: "#2b261f",
            // On paper "bright" must mean darker or equal, never fainter: the
            // old brights were lighter than the normals (brightYellow 3.27:1).
            // So the normals are the lighter half of each pair, all >= 4.5:1.
            brightBlack: "#7a7262",
            red: "#c24a2f",
            brightRed: "#b23d26",
            green: "#5a7724",
            brightGreen: "#4f6a1f",
            yellow: "#94701a",
            // Was #8a6410, dE 5.3 from the copper accent: a warning read as
            // the accent. A greener ochre, 5.56:1 and dE 7.2.
            brightYellow: "#7d6510",
            blue: "#3a69a0",
            brightBlue: "#2f5d93",
            magenta: "#934f88",
            brightMagenta: "#84447a",
            cyan: "#267a76",
            brightCyan: "#1f6d6a",
            white: "#2b261f",
            brightWhite: "#1f1b15"
        }
    },
    slate: {
        id: "slate",
        label: "Slate (dark, cool)",
        mode: "dark",
        accent: "#ffa94d",
        vars: { ...SLATE_VARS, ...COMPACT },
        monacoId: "devdeck-slate",
        termLineHeight: 1.1,
        xterm: {
            background: "#0c0f14",
            foreground: "#eef1f7",
            cursor: "#ffa94d",
            cursorAccent: "#0c0f14",
            selectionBackground: "#34405a",
            black: "#0c0f14",
            brightBlack: "#6c7486",
            red: "#ff7b6b",
            brightRed: "#ff958a",
            green: "#4fdc95",
            brightGreen: "#7ae6ae",
            // A gold of its own. Yellow used to BE the accent (#ffa94d), so
            // every npm/git warning and every number in the editor spent the
            // one accent on a fact. dE 9 from the accent, 12.8:1 on the ground.
            yellow: "#f2d06b",
            brightYellow: "#ffe08a",
            blue: "#6aa6ff",
            brightBlue: "#8bbcff",
            magenta: "#b69bf0",
            brightMagenta: "#c9b4f5",
            cyan: "#5fd0c4",
            brightCyan: "#82ddd3",
            white: "#eef1f7",
            brightWhite: "#f8fafd"
        }
    }
}

/**
 * Accent swatches, one set per mode. One list cannot serve both: a colour
 * that is a 3:1 mark on a dark ground is a 2.3:1 smudge on paper, and the old
 * single list failed on Washi for every entry - two of which were also exactly
 * Sumi's --ok and --clay, making "the one accent" read as success or agent.
 * The two lists are index-aligned (amber/copper, gold/ochre, sky/blue, violet,
 * pink/berry, teal), so a preset can follow a light/dark switch - see
 * accentAcross. tests/themeContrast.test.ts holds every one to the floors.
 */
export const ACCENT_PRESETS: Record<Theme["mode"], readonly string[]> = {
    dark: ["#ffa94d", "#e9c46a", "#5fb3ff", "#a98bff", "#f283b5", "#4fd1c5"],
    light: ["#9c5520", "#846500", "#2b63b0", "#6a4fb0", "#a83a6a", "#1d6f6b"]
}

/**
 * The swatches' names, index-aligned with ACCENT_PRESETS. A swatch announced as
 * "Accent #5fb3ff" names nothing a person would say; DESIGN.md calls them these.
 */
export const ACCENT_PRESET_NAMES: Record<Theme["mode"], readonly string[]> = {
    dark: ["amber", "gold", "sky", "violet", "pink", "teal"],
    light: ["copper", "ochre", "blue", "violet", "berry", "teal"]
}

/** A preset's name in `mode`, or undefined for a colour that is not one (a custom pick). */
export function accentPresetName(mode: Theme["mode"], accent: string): string | undefined {
    const i = ACCENT_PRESETS[mode].indexOf(accent.trim().toLowerCase())
    return i >= 0 ? ACCENT_PRESET_NAMES[mode][i] : undefined
}

/**
 * Each theme's default accent before the audit-2 palette. A persisted accent
 * equal to one of these was never picked - it is the old default the store
 * wrote on first run - so migrateAppearance moves it to the new default rather
 * than freezing a profile on a value that failed contrast (Washi's #b07a4a was
 * 2.92:1 on its own content plane).
 */
const RETIRED_DEFAULT_ACCENTS: Record<ThemeId, readonly string[]> = {
    sumi: ["#b8895c"],
    washi: ["#b07a4a"],
    slate: ["#eba65c"]
}

/** Every colour in this file is a 6-digit hex, with or without the leading `#`. */
const HEX6 = /^#?([0-9a-f]{6})$/i

/** Shift a hex color toward white (amt>0) or black (amt<0) - the hover step's primitive. */
export function shade(hex: string, amt: number): string {
    const m = HEX6.exec(hex.trim())
    if (!m) return hex
    const n = parseInt(m[1], 16)
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
        amt >= 0 ? c + (255 - c) * amt : c * (1 + amt)
    )
    return (
        "#" +
        ch.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")
    )
}

/** WCAG 2.x relative luminance, 0 (black) to 1 (white). 0 for an unparseable hex. */
export function relLuminance(hex: string): number {
    const m = HEX6.exec(hex.trim())
    if (!m) return 0
    const n = parseInt(m[1], 16)
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    })
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

/** WCAG contrast ratio between two hex colors, 1 (identical) to 21 (black on white). */
export function contrast(a: string, b: string): number {
    const la = relLuminance(a)
    const lb = relLuminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * The two inks a filled accent block can carry. Both are values the palette
 * already ships - `--on-accent`'s old literal, and Washi's `--on-danger` - so
 * deriving the ink introduces no new colour, only a choice between two.
 */
const INK_DARK = "#14110d"
const INK_LIGHT = "#f6f6f4"

/**
 * The luminance at which INK_DARK and INK_LIGHT contrast *equally* against the
 * same colour, for THIS ink pair: sqrt((Ld + 0.05) * (Ll + 0.05)) - 0.05,
 * where Ld = 0.00579 and Ll = 0.92036. At or above it a colour takes dark ink;
 * below it, light ink. Picking the pair's own crossover rather than pure
 * black/white's 0.1791 is what maximises the worst case below.
 *
 * One constant with one meaning - "which pole is this colour nearer, for
 * contrast purposes" - and that single question answers both questions below:
 * which ink does this fill take, and which way is *away* from this ground.
 *
 * The worst case is a real limit, not an oversight: an accent sitting exactly
 * on the crossover gives **4.17:1** whichever ink it takes, under the 4.5 text
 * floor. No two-ink scheme can do better - clearing 4.5 for every possible
 * accent needs an ink pair at 20.25:1 or more, which only pure black on pure
 * white reaches (4.58:1), and spending the palette's warm near-black to buy
 * 0.4 of a point in a band no shipped accent occupies is not a trade this
 * system makes. The band is roughly L 0.16-0.21 - a mid-dark accent - and all
 * three shipped accents are outside it (0.1367 Washi, below it and taking the
 * light ink; 0.3596 Sumi; 0.5017 Slate - measuring 5.20 / 7.34 / 9.89). So are
 * all twelve ACCENT_PRESETS (light 0.118-0.157, dark 0.341-0.578).
 */
const INK_CROSSOVER = 0.18267

/** One hover step: 18% of the remaining headroom, as it has always been. */
const HOVER_STEP = 0.18

/**
 * The smallest contrast ratio that still reads as a change. Calibrated on the
 * smallest step this system already relies on to be seen - `--bg` to `--bg-2`,
 * the lifted-surface step, which measured 1.058 Sumi / 1.094 Washi / 1.067
 * Slate when this was set (1.09 / 1.09 / 1.08 since audit 2) - and rounded down to the nearest hundredth rather than picked. Below
 * it the hover does not read, and `stepAway` inverts the step instead. In
 * practice only an accent within a few percent of a pole falls under it: white
 * cannot get whiter (1.00), `#fafafa` reaches 1.01, `#0a0a0a` 1.008.
 */
const MIN_STEP = 1.05

/** WCAG AA for body text - the floor an inverted step may not push a pair below. */
const TEXT_FLOOR = 4.5

/**
 * Step `color` one hover-step AWAY from `pole` - the colour it has to stay
 * legible against.
 *
 * This is the whole fix. The old derivation asked the theme's *mode* which way
 * to go, which is a question about the ground and not about the colour sitting
 * on it: on Washi it darkened `--accent-soft` unconditionally, which is right
 * for accent ink on pale paper and wrong for an accent *fill* under near-black
 * ink - one token was doing both jobs, and only the light theme exposed it.
 * Asking instead "which way is away from the thing this has to stay legible
 * against" makes the direction a property of the resolved pair, so it holds for
 * an arbitrary accent: away is the only direction that cannot cost contrast,
 * which turns "hover is never harder to read than rest" into a property of the
 * derivation rather than a fact about the three shipped accents.
 *
 * `shade` is multiplicative, so the away direction runs out of headroom once
 * the colour is already at that pole - a white accent cannot get whiter. When
 * the away step would be imperceptible the step is inverted, because a hover
 * that changes nothing is a broken hover. The inversion is refused if it would
 * put the pair under the text floor: an invisible hover is a smaller failure
 * than an illegible label.
 */
function stepAway(color: string, pole: string): string {
    const dir = relLuminance(pole) < INK_CROSSOVER ? HOVER_STEP : -HOVER_STEP
    const away = shade(color, dir)
    if (contrast(away, color) >= MIN_STEP) return away
    const inverted = shade(color, -dir)
    return contrast(inverted, pole) >= TEXT_FLOOR ? inverted : away
}

/** The three accent values no theme declares, because all three are functions of the accent. */
export interface AccentVars {
    /** Accent INK under the cursor - one step away from the page ground. */
    "--accent-soft": string
    /** The accent FILL under the cursor - one step away from its own label. */
    "--accent-lift": string
    /** The ink a filled accent block carries, at rest and on hover alike. */
    "--on-accent": string
}

/**
 * Derive the accent's dependent values from the accent that will actually
 * paint, plus the ground it paints on.
 *
 * `--accent-soft` and `--accent-lift` are two tokens because they have
 * opposite requirements. Soft is *ink on the page*, so it must move away from
 * the ground. Lift is a *fill under a label*, so it must move away from the
 * label. On a dark theme both point the same way, which is why one token
 * survived this long; on Washi they point in opposite directions, and one
 * token cannot be both without lying about one of them.
 *
 * `--on-accent` is chosen for the accent's own luminance, and because
 * `--accent-lift` steps away from that ink, the lift moves *further* from the
 * crossover - so the one ink chosen here is the right ink at rest and on
 * hover, for any accent. That is the hole this closes.
 *
 * What it cannot do: rescue an accent that is already illegible at rest. A
 * near-white pick on Washi reads 1.10:1 against the paper and the soft step
 * only reaches 1.39:1; a near-black pick on Slate reads 1.03:1 and reaches
 * 1.60:1. The derivation makes the hover honest for any accent; it does not
 * make any accent usable, and the picker has no floor of its own.
 */
export function deriveAccentVars(accent: string, bg: string): AccentVars {
    const onAccent = relLuminance(accent) >= INK_CROSSOVER ? INK_DARK : INK_LIGHT
    return {
        "--accent-soft": stepAway(accent, bg),
        "--accent-lift": stepAway(accent, onAccent),
        "--on-accent": onAccent
    }
}

/**
 * The terminal palette for a theme under the accent that actually resolves.
 *
 * The cursor is the terminal's one accent spend, so it follows the user's
 * pick: it used to be the literal `THEMES[id].xterm.cursor`, and a sky accent
 * left an amber cursor - two accents on one screen. The glyph under a block
 * cursor takes `--on-accent`, the ink chosen to read on that accent.
 */
export function xtermThemeFor(theme: Theme, accent?: string, dead = false): XtermTheme {
    // A pane with no process (held after an exit, or never started) draws its
    // cursor in the ground colour: a live accent block at the last line said
    // "type here" over a terminal nothing would read.
    if (dead) return { ...theme.xterm, cursor: theme.xterm.background, cursorAccent: theme.xterm.foreground }
    const ac = resolveAccent(accent, theme)
    return { ...theme.xterm, cursor: ac, cursorAccent: deriveAccentVars(ac, theme.vars["--bg"])["--on-accent"] }
}

/** The skin a fresh install gets. Must match `DEFAULTS.appearance` in settings.ts. */
export const DEFAULT_THEME_ID: ThemeId = "slate"

/**
 * Resolve a persisted theme id to a theme, defaulting when it names none.
 *
 * 0.12.0 shipped seven themes; three survive. `settings.json` is untyped JSON on
 * disk, so it can still name a deleted theme - or, hand-edited, no string at
 * all - and indexing `THEMES` directly would hand `undefined` to applyTheme and
 * paint an unstyled window. Ownership rather than truthiness, so "constructor"
 * misses instead of resolving to an inherited function.
 */
export function resolveTheme(id: unknown): Theme {
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(THEMES, id)
        ? THEMES[id as ThemeId]
        : THEMES[DEFAULT_THEME_ID]
}

/**
 * Resolve a persisted accent to a colour the derivations can reason about.
 *
 * `appearance.accent` is untyped JSON on disk exactly as the theme id is, and
 * the colour input is not the only thing that can write it. An unparseable
 * value used to reach the DOM as a dropped declaration - `--accent` silently
 * left on the stylesheet's fallback while everything derived beside it was
 * derived from a luminance of zero. Resolve it once, here, so every value
 * below is derived from the colour that actually paints.
 */
export function resolveAccent(accent: unknown, theme: Theme): string {
    const m = typeof accent === "string" ? HEX6.exec(accent.trim()) : null
    // Normalised, not echoed: `aabbcc` parses here but is not a valid CSS
    // colour, and the whole point of resolving is that what is derived and what
    // is painted are the same string.
    return m ? "#" + m[1].toLowerCase() : theme.accent
}

/** Apply a theme's CSS variables, then the accent (user choice) and all it implies. */
/** Palette keys the last applyTheme wrote, so the next one can take back what it doesn't set. */
let appliedPaletteKeys: string[] = []

export function applyTheme(id: ThemeId, accent?: string): void {
    const theme = resolveTheme(id)
    const root = document.documentElement
    // A key only one theme declares (Washi's --border-strong) used to outlive
    // that theme: setProperty never removes, so switching Washi -> Sumi kept
    // Washi's light-ground border on a dark ground until restart. Removing it
    // hands the property back to the :root derivation in styles.css.
    for (const k of appliedPaletteKeys) if (!(k in theme.vars)) root.style.removeProperty(k)
    appliedPaletteKeys = Object.keys(theme.vars)
    for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v)
    const ac = resolveAccent(accent, theme)
    root.style.setProperty("--accent", ac)
    // Derived from the resolved accent and the theme's real ground - never from
    // `mode`, and never from a literal in the palette above, which is what let
    // a documented contrast figure be measured against a colour nothing painted.
    for (const [k, v] of Object.entries(deriveAccentVars(ac, theme.vars["--bg"])))
        root.style.setProperty(k, v)
    // The resolved id, not the requested one - the attribute must never name a
    // theme the palette above did not actually apply.
    root.dataset.theme = theme.id
    // Native controls (checkboxes, scrollbars, date pickers) paint from
    // color-scheme, not from the palette: without it a dark theme drew a
    // bright white checkbox. The theme's own `mode` is the token for it.
    root.style.colorScheme = theme.mode
}

// ---------- Design styles (shape / depth / type - independent of color) ----------
// A *style* sets how surfaces feel: corner radius, border weight, depth, and
// typography. It layers on top of the color themes above (style × theme are
// orthogonal). The CSS lives under `[data-style="..."]` in styles.css.
export type StyleId = "wabi" | "modern"

export interface DesignStyle {
    id: StyleId
    label: string
    description: string
}

export const STYLES: Record<StyleId, DesignStyle> = {
    wabi: {
        id: "wabi",
        label: "Wabi-sabi",
        description: "Warm, soft, generous - the original feel."
    },
    modern: {
        id: "modern",
        label: "Modern Pro",
        description: "Contemporary product UI: crisp radii, subtle elevation, tight grotesk type, line icons."
    }
}

/** The style a fresh install gets. Must match `DEFAULTS.appearance` in settings.ts. */
export const DEFAULT_STYLE_ID: StyleId = "modern"

/** Resolve a persisted style id to a style, defaulting when it names none. See resolveTheme. */
export function resolveStyle(id: unknown): DesignStyle {
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(STYLES, id)
        ? STYLES[id as StyleId]
        : STYLES[DEFAULT_STYLE_ID]
}

/** Apply a design style (sets the `data-style` attribute the CSS keys off). */
export function applyStyle(id: StyleId): void {
    document.documentElement.dataset.style = resolveStyle(id).id
}

/**
 * Coerce a persisted appearance block onto skins that still exist.
 *
 * Resolving inside applyTheme/applyStyle is not enough on its own: the store
 * keeps whatever settings.json said, and every other reader indexes THAT -
 * the Monaco panels' `THEMES[theme].monacoId`, the xterm palette, the accent
 * Reset button. Left alone, a 0.12.0 profile naming a deleted skin paints a
 * correct window that the Appearance picker then shows as nothing-selected,
 * and throws the first time a terminal asks for its palette.
 *
 * The accent is a user choice that outlives the theme it was first defaulted
 * from, and in general we cannot tell a picked colour from an inherited one -
 * so it is kept. The one exception is a theme's *retired* default: that value
 * is what the store wrote, not what the user chose, so it follows the theme to
 * its current default.
 */
/**
 * The accent a saved appearance carries, or - when it carries none - the
 * accent of the theme it DOES name.
 *
 * Loading spread the defaults under the saved object, so a profile with
 * `theme: "sumi"` and no `accent` (an old one, or hand-edited) inherited the
 * DEFAULT theme's accent: Sumi painted with Slate's amber (ux 2026-12-30,
 * Skins caveat). Absent is not "the default theme's value"; it is "this
 * theme's own".
 */
export function savedAccent(saved: { theme?: unknown; accent?: unknown } | undefined): string {
    return typeof saved?.accent === "string" ? saved.accent : resolveTheme(saved?.theme).accent
}

export function migrateAppearance<T extends { theme: ThemeId; style: StyleId; accent?: string }>(appearance: T): T {
    const theme = resolveTheme(appearance.theme)
    const out = { ...appearance, theme: theme.id, style: resolveStyle(appearance.style).id }
    if (typeof appearance.accent === "string") {
        const ac = resolveAccent(appearance.accent, theme)
        if (RETIRED_DEFAULT_ACCENTS[theme.id].includes(ac)) out.accent = theme.accent
    }
    return out
}

// ---------- Match system light/dark ----------
// Off by default. When on, the OS chooses between light and dark and the user
// chooses only WHICH dark: Washi is the one light theme, so there is nothing to
// choose on that side. The effective theme is still written to
// `appearance.theme`, so every reader of that field (the xterm palette, the
// Monaco theme, the accent Reset) keeps working without knowing this exists.

export type DarkThemeId = Exclude<ThemeId, "washi">

/** The dark theme Match system uses until the user picks one. */
export const DEFAULT_DARK_THEME: DarkThemeId = "sumi"

/** The theme Match system paints while the OS is in light mode. */
export const SYSTEM_LIGHT_THEME: ThemeId = "washi"

/** Is this theme id one Match system may use for the dark side? */
export function isDarkTheme(id: unknown): id is DarkThemeId {
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(THEMES, id) && THEMES[id as ThemeId].mode === "dark"
}

/** Resolve a persisted dark-theme choice, defaulting when it names no dark theme. */
export function resolveDarkTheme(id: unknown): DarkThemeId {
    return isDarkTheme(id) ? id : DEFAULT_DARK_THEME
}

/** The theme Match system paints for an OS colour scheme. Pure. */
export function systemTheme(osDark: boolean, darkTheme: DarkThemeId): ThemeId {
    return osDark ? darkTheme : SYSTEM_LIGHT_THEME
}

/**
 * The accent to carry across a theme change the user did not make.
 *
 * A hand-picked theme resets the accent to that theme's default (setAppearance
 * always has). A switch the OS made is different: resetting there would wipe a
 * picked accent every evening. So an accent that is still the old theme's own
 * default follows to the new theme's default, a preset follows to its partner
 * in the other mode's list (a dark-ground preset is under 3:1 on paper), and
 * anything else is a choice and stays. Compared after resolving, so `#B8895C`
 * and `b8895c` are the same pick.
 */
export function accentAcross(accent: string, from: ThemeId, to: ThemeId): string {
    const fromTheme = resolveTheme(from)
    const toTheme = resolveTheme(to)
    const ac = resolveAccent(accent, fromTheme)
    if (ac === fromTheme.accent) return toTheme.accent
    if (fromTheme.mode !== toTheme.mode) {
        const i = ACCENT_PRESETS[fromTheme.mode].indexOf(ac)
        if (i >= 0) return ACCENT_PRESETS[toTheme.mode][i]
    }
    return accent
}

export interface AppearanceState {
    theme: ThemeId
    style: StyleId
    accent: string
    /** Follow the OS light/dark setting. */
    matchSystem: boolean
    /** The dark theme Match system uses - also the last dark theme picked by hand. */
    darkTheme: DarkThemeId
}

/**
 * Apply an appearance change, with Match system folded in. Pure: the OS scheme
 * is an argument so the rules can be tested without a window.
 *
 * - Picking a dark theme by hand also records it as the dark choice, so turning
 *   Match system on later lands on the dark theme the user last wanted.
 * - With Match system on, the theme is the OS's call: a hand pick of a dark
 *   theme only changes which dark, and takes effect when the OS is dark.
 * - Accent: an explicit accent wins; a hand-picked theme resets it to that
 *   theme's default (the long-standing rule); a system-made switch carries it
 *   with `accentAcross`.
 *
 * Call with an empty patch to re-derive after the OS scheme changed.
 */
export function nextAppearance(
    prev: AppearanceState,
    patch: Partial<AppearanceState>,
    osDark: boolean
): AppearanceState {
    const next: AppearanceState = { ...prev, ...patch }
    // Turning Match system on while a dark theme is painting keeps THAT dark:
    // the remembered choice may be a stale default (a fresh install is Slate
    // but remembers Sumi), and a toggle must not swap a Slate user to Sumi.
    if (patch.matchSystem === true && !prev.matchSystem && patch.darkTheme === undefined && isDarkTheme(prev.theme)) {
        next.darkTheme = prev.theme
    }
    if (isDarkTheme(patch.theme)) next.darkTheme = patch.theme
    next.darkTheme = resolveDarkTheme(next.darkTheme)
    if (next.matchSystem) next.theme = systemTheme(osDark, next.darkTheme)
    if (patch.accent === undefined && next.theme !== prev.theme) {
        // "By hand" means the hand pick is what actually painted - under Match
        // system a dark pick while the OS is light leaves Washi, so it changes
        // nothing here and the accent must not be reset under the user.
        next.accent =
            patch.theme !== undefined && patch.theme === next.theme
                ? THEMES[next.theme].accent
                : accentAcross(prev.accent, prev.theme, next.theme)
    }
    return next
}

/**
 * Coerce the two Match-system fields of a persisted appearance block. Off unless
 * explicitly on. With no remembered dark theme, a dark current theme seeds it.
 */
export function migrateSystemMatch<T extends object>(
    appearance: T & { matchSystem?: unknown; darkTheme?: unknown; theme?: unknown }
): Omit<T, "matchSystem" | "darkTheme"> & { matchSystem: boolean; darkTheme: DarkThemeId } {
    return {
        ...appearance,
        matchSystem: appearance.matchSystem === true,
        darkTheme: resolveDarkTheme(isDarkTheme(appearance.darkTheme) ? appearance.darkTheme : appearance.theme)
    }
}
