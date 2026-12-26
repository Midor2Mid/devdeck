import type { IconName } from "./components/Icon"
import type { RunMode } from "./settings"

/**
 * The 24-grid icon a launch preset draws, from the glyph stored in its `icon`.
 *
 * Presets persist a Unicode glyph (`"⚡"`, `"⚒"`) - the starter set shipped
 * them, and an existing install keeps its copy forever - so the mapping is from
 * the stored glyph, not from the preset id: a renamed or duplicated preset
 * keeps its icon. A glyph DevDeck never shipped is the user's own choice and
 * comes back as null, for the caller to print as text.
 */
const BY_GLYPH: Record<string, IconName> = {
    "\u2733": "sparkle", // ✳
    "\u2734": "sparkle", // ✴
    "*": "sparkle",
    "\u26a1": "zap", // ⚡
    "\u25c6": "diamond", // ◆
    "\u25c7": "diamond", // ◇
    "\u25b6": "play", // ▶
    "\u25ba": "play", // ►
    "\u2692": "hammer", // ⚒
    "\u2713": "check", // ✓
    "\u2714": "check", // ✔
    "\u276f": "terminal", // ❯
    ">": "terminal"
}

export function presetIcon(icon: string, runMode: RunMode): IconName | null {
    // U+FE0F (emoji presentation) is how a pasted "⚡️" differs from "⚡".
    const g = icon.replace(/\ufe0f/g, "").trim()
    if (!g) return runMode === "normal" ? "terminal" : "sparkle"
    return BY_GLYPH[g] ?? null
}
