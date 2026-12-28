import { resolveAccent, type Theme } from "./themes"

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
 * blue, punctuation muted.
 *
 * No rule takes the accent. Keywords, operators and tags used to, and
 * `function` took `--accent-soft`: in a TypeScript file that was the largest
 * accent spend in the app, on nothing a person could act on, and it stayed
 * amber when the user picked another accent. The accent budget (DESIGN.md)
 * records the cut; the editor's one accent is its cursor (monacoThemeData).
 */
export function monacoRules(t: Theme): MonacoRule[] {
    const v = t.vars
    const x = t.xterm
    const role = {
        text: v["--text"],
        faint: v["--faint"],
        muted: v["--muted"],
        keyword: x.blue,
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
        ...by("keyword", [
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
        // A call reads as an identifier: the keyword around it already says
        // what kind of line this is.
        ...by("text", ["variable", "variable.predefined", "function"]),
        ...by("special", ["regexp", "predefined.sql"]),
        ...by("danger", ["invalid"])
    ]
}

/** What `monaco.editor.defineTheme` takes, kept free of a monaco import so a test can read it. */
export interface MonacoThemeData {
    base: "vs" | "vs-dark"
    inherit: boolean
    rules: MonacoRule[]
    colors: Record<string, string>
}

/**
 * The whole Monaco theme for an app theme under the accent that resolves.
 *
 * The cursor is the editor's only accent spend, and it is the user's accent:
 * themes used to be defined once at import from the theme's default, so a
 * picked accent stopped at the chrome. EditorPanel re-defines on a change.
 */
export function monacoThemeData(t: Theme, accent?: string): MonacoThemeData {
    const v = t.vars
    const x = t.xterm
    return {
        base: t.mode === "light" ? "vs" : "vs-dark",
        inherit: true,
        rules: monacoRules(t),
        colors: {
            "editor.background": x.background,
            "editor.foreground": v["--text"],
            "editorLineNumber.foreground": v["--faint"],
            "editorLineNumber.activeForeground": v["--muted"],
            "editorCursor.foreground": resolveAccent(accent, t),
            "editor.selectionBackground": x.selectionBackground,
            "editor.lineHighlightBackground": v["--bg"],
            "editorWidget.background": v["--bg-2"],
            "editorWidget.border": v["--border"],
            "editorSuggestWidget.background": v["--bg-2"],
            "editorSuggestWidget.selectedBackground": v["--border-soft"],
            "editorIndentGuide.background1": v["--border-soft"],
            "editorGutter.background": x.background,
            // Bracket-pair colours default to Monaco's gold/orchid/blue, the same
            // in every skin; take them from the theme's own terminal palette.
            "editorBracketHighlight.foreground1": x.yellow,
            "editorBracketHighlight.foreground2": x.magenta,
            "editorBracketHighlight.foreground3": x.cyan,
            "editorBracketHighlight.foreground4": x.yellow,
            "editorBracketHighlight.foreground5": x.magenta,
            "editorBracketHighlight.foreground6": x.cyan,
            "editorBracketHighlight.unexpectedBracket.foreground": v["--danger"],
            "minimap.background": x.background
        }
    }
}
