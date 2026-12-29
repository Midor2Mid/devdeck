/**
 * One way to compare a font family name, used on both sides of the "is this
 * font installed?" check: main normalises what the registry lists, the
 * renderer normalises what the user typed, and only the two normal forms meet.
 *
 * Windows names a face, not a family - "Consolas Bold Italic", "Fira Code
 * Retina", "Cascadia Mono Regular" - while CSS names the family. Trailing style
 * words are stripped from both, so "Fira Code" and "Fira Code Retina" meet at
 * "fira code". It strips a family's own last word when that word is a style
 * word too ("Arial Black" -> "arial"); because both sides are stripped the same
 * way that only ever widens a match to a sibling family that is installed
 * alongside it, which is the cost of not shipping a font-name database.
 */

/** Weight, slant, width and optical words a face name adds to its family. */
const STYLE_WORDS = new Set([
    "regular",
    "normal",
    "book",
    "roman",
    "italic",
    "oblique",
    "thin",
    "hairline",
    "extralight",
    "ultralight",
    "light",
    "semilight",
    "demilight",
    "medium",
    "semibold",
    "demibold",
    "bold",
    "extrabold",
    "ultrabold",
    "black",
    "heavy",
    "retina",
    "condensed",
    "semicondensed",
    "extracondensed",
    "narrow",
    "expanded",
    "variable"
])

/**
 * Lower-cased, whitespace-collapsed, with trailing style words removed. Never
 * strips the last remaining word, so a family called "Light" stays "light".
 */
export function normalizeFamily(name: string): string {
    const words = name.trim().toLowerCase().split(/\s+/).filter(Boolean)
    while (words.length > 1 && STYLE_WORDS.has(words[words.length - 1])) words.pop()
    return words.join(" ")
}

/**
 * What main reports about installed fonts. `unknown` is "we asked and could
 * not find out" - never an empty list, which would render every font as
 * missing. `reason` says why, so the note can too: `platform` is not Windows
 * (there is no registry to read), `unreadable` is Windows where reg.exe or the
 * IPC failed.
 */
export type InstalledFonts =
    | { state: "known"; families: string[] }
    | { state: "unknown"; reason: "platform" | "unreadable" }
