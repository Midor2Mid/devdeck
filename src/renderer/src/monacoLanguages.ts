/*
 * Which languages the editor understands, and which ones Monaco is actually asked
 * to load.
 *
 * Deliberately free of any `monaco-editor` import so it can be tested in a plain
 * node environment: `monaco-setup.ts` is browser-only, and the thing worth guarding
 * is the DATA - that nothing asks for a language we did not bundle.
 *
 * monaco-editor ships 83 basic languages plus 4 rich language services. Bundling all
 * of them costs about 98MB of a 178MB app.asar, most of it grammars this app can
 * never open (abap, postiats, freemarker2...). `monaco-setup.ts` imports only the
 * contributions listed here.
 */

/** File extension to Monaco language id. Anything absent opens as plaintext. */
export const LANG: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    json: "json",
    css: "css",
    scss: "scss",
    less: "less",
    html: "html",
    htm: "html",
    md: "markdown",
    markdown: "markdown",
    py: "python",
    go: "go",
    rs: "rust",
    java: "java",
    c: "c",
    h: "cpp",
    cpp: "cpp",
    cc: "cpp",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    sh: "shell",
    bash: "shell",
    ps1: "powershell",
    yml: "yaml",
    yaml: "yaml",
    xml: "xml",
    sql: "sql",
    toml: "ini",
    ini: "ini",
    dockerfile: "dockerfile"
}

export function langFor(name: string): string {
    const ext = name.split(".").pop()?.toLowerCase() ?? ""
    return LANG[ext] ?? "plaintext"
}

/**
 * Every language id the bundle can actually highlight. Each one must be
 * REGISTERED by an imported contribution - a language service alone does not
 * register its id or colour it (only json's does), which is how .js/.ts/.css/.html
 * once rendered in a single colour. The cpp contribution registers plain c too.
 *
 * Adding an entry to LANG without a matching contribution import in
 * monaco-setup.ts degrades that file type to plaintext with no error anywhere,
 * which is why tests/monacoLanguages.test.ts compares the two.
 */
export const BUNDLED_LANGUAGES: string[] = [
    // rich services (completions, diagnostics, formatting - each has a web worker),
    // coloured by their basic-language grammar
    "typescript",
    "javascript",
    "json",
    "css",
    "scss",
    "less",
    "html",
    "handlebars",
    "razor",
    // basic languages (tokenizer and colours only)
    "markdown",
    "python",
    "go",
    "rust",
    "java",
    "c",
    "cpp",
    "csharp",
    "php",
    "ruby",
    "shell",
    "powershell",
    "yaml",
    "xml",
    "sql",
    "ini",
    "dockerfile"
]

/** Colour-only ids for large files, kept away from their language worker. */
export const LARGE_TS = "typescript-large"
export const LARGE_JS = "javascript-large"
export const LARGE_CSS = "css-large"
export const LARGE_SCSS = "scss-large"
export const LARGE_LESS = "less-large"
export const LARGE_JSON = "json-large"

/** The colour-only id for each language whose worker a large file skips. */
const LARGE_IDS: Record<string, string> = {
    typescript: LARGE_TS,
    javascript: LARGE_JS,
    css: LARGE_CSS,
    scss: LARGE_SCSS,
    less: LARGE_LESS,
    json: LARGE_JSON
}

/**
 * The language a file opens as: its own, except that a large TS/JS/CSS/JSON
 * (also .scss/.less, which feed the CSS worker) file takes the colour-only id (`big` from isBigScript). Pure.
 */
export function editorLanguage(name: string, big: boolean): string {
    const lang = langFor(name)
    return big ? (LARGE_IDS[lang] ?? lang) : lang
}

/**
 * Colours for LARGE_JSON. Monaco's own JSON tokenizer lives inside the json
 * service and is not exported, so a large .json gets this small grammar: keys,
 * strings, numbers and the three keywords, under the token names the theme
 * already colours for json (monacoTheme.ts). Data only.
 */
export const LARGE_JSON_GRAMMAR = {
    tokenizer: {
        root: [
            [/"(?:[^"\\]|\\.)*"(?=\s*:)/, "string.key.json"],
            [/"(?:[^"\\]|\\.)*"/, "string.value.json"],
            [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number.json"],
            [/\b(?:true|false|null)\b/, "keyword.json"],
            [/[{}[\],:]/, "delimiter.json"]
        ]
    }
}
