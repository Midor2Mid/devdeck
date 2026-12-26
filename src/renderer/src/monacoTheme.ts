import { deriveAccentVars, type Theme } from "./themes"

/** A Monaco token rule, the shape `monaco.editor.defineTheme` takes. */
export interface MonacoRule {
    token: string
    foreground?: string
    background?: string
    fontStyle?: string
}

const hex = (c: string): string => c.replace("#", "")

/**
 * The token rules for one app theme, every colour taken from its palette.
 *
 * Pure (no monaco import) so a test can hold it against the token list of
 * Monaco's own vs / vs-dark / hc themes. `inherit: true` keeps those base
 * themes underneath, so any token they colour that is missing here paints a
 * literal from no DevDeck skin - QA found `#b5cea8` CSS numbers, `#ce9178`
 * JSON values, `#808080` HTML delimiters on dark and `#0000ff` / `#383838` on
 * Washi. Monaco resolves a token by its longest matching prefix, so a base
 * rule like `attribute.value.number.css` beats our `attribute.value.number`:
 * the language-suffixed names are listed explicitly for that reason.
 *
 * Mapped by role onto the same few palette slots the terminal uses: strings
 * green, numbers and constants yellow, types and keys cyan, keywords and tags
 * the accent, punctuation muted.
 */
export function monacoRules(t: Theme): MonacoRule[] {
    const v = t.vars
    const x = t.xterm
    // `--accent-soft` is derived, not declared - the palette used to carry a
    // literal that applyTheme overwrote, and reading it here painted Monaco a
    // colour the app itself never showed. Derived from the theme's OWN accent:
    // Monaco themes are defined once at import, so a user-picked accent does
    // not reach them (the keyword token has always had the same limitation).
    const accentSoft = deriveAccentVars(t.accent, v["--bg"])["--accent-soft"]
    const role = {
        text: v["--text"],
        faint: v["--faint"],
        muted: v["--muted"],
        accent: v["--accent"],
        string: x.green,
        number: x.yellow,
        type: x.cyan,
        special: x.magenta,
        danger: v["--danger"]
    }
    const by = (slot: keyof typeof role, tokens: string[]): MonacoRule[] =>
        tokens.map((token) => ({ token, foreground: hex(role[slot]) }))
    return [
        { token: "", foreground: hex(role.text), background: hex(x.background) },
        { token: "comment", foreground: hex(role.faint), fontStyle: "italic" },
        ...by("string", [
            "string",
            "string.html",
            "string.sql",
            "string.yaml",
            "string.value",
            "string.value.json",
            "attribute.value",
            "attribute.value.html",
            "attribute.value.xml",
            "metatag.content.html",
            "meta.tag"
        ]),
        ...by("number", [
            "number",
            "number.hex",
            "constant",
            "keyword.json",
            "attribute.name",
            "attribute.value.number",
            "attribute.value.number.css",
            "attribute.value.unit",
            "attribute.value.unit.css",
            "attribute.value.hex.css"
        ]),
        ...by("type", ["type", "type.identifier", "key", "string.key", "string.key.json", "variable.parameter"]),
        ...by("accent", [
            "keyword",
            "keyword.flow",
            "keyword.flow.scss",
            "operator",
            "tag",
            "tag.class.pug",
            "tag.id.pug",
            "metatag",
            "metatag.html",
            "metatag.xml"
        ]),
        ...by("muted", [
            "delimiter",
            "delimiter.html",
            "delimiter.xml",
            "operator.scss",
            "operator.sql",
            "operator.swift",
            "annotation",
            "meta",
            "meta.scss"
        ]),
        ...by("text", ["variable", "variable.predefined"]),
        ...by("special", ["regexp", "predefined.sql"]),
        ...by("danger", ["invalid"]),
        { token: "function", foreground: hex(accentSoft) }
    ]
}
