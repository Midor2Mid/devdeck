/*
 * Monaco bootstrap for an offline Electron app:
 *  - bundle the language web workers locally via Vite `?worker` (no CDN),
 *  - point @monaco-editor/react at this local monaco instance,
 *  - define the wabi-sabi "Sumi & Kinari" editor theme.
 * Importing this module once (from EditorPanel) runs all of the above.
 */
// editor.api, NOT "monaco-editor": the package entry is editor.main.js, which
// imports all 83 basic languages and all 4 services - about 98MB of a 178MB
// app.asar, most of it grammars this app can never open. editor.api is the same
// editor with the same features and no languages at all; each one below is opted
// into deliberately. Keep the list in step with monacoLanguages.ts, which
// tests/monacoLanguages.test.ts enforces in both directions.
import * as monaco from "monaco-editor/esm/vs/editor/editor.api"

// The four rich services: completions, diagnostics, formatting, each with a worker
// wired up below. typescript also serves javascript; css also serves scss and less;
// html also serves handlebars and razor.
import "monaco-editor/esm/vs/language/typescript/monaco.contribution"
import "monaco-editor/esm/vs/language/json/monaco.contribution"
import "monaco-editor/esm/vs/language/css/monaco.contribution"
import "monaco-editor/esm/vs/language/html/monaco.contribution"

// A service is NOT a language. Of the four, only json registers its id and a
// tokenizer; typescript/css/html attach to ids someone else must register, and
// their colours live in the basic-language grammars below. Without these every
// .js/.ts/.css/.html file opened as an unknown language in one flat colour while
// the editor still advertised syntax highlighting.
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution"
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution"
import "monaco-editor/esm/vs/basic-languages/css/css.contribution"
import "monaco-editor/esm/vs/basic-languages/scss/scss.contribution"
import "monaco-editor/esm/vs/basic-languages/less/less.contribution"
import "monaco-editor/esm/vs/basic-languages/html/html.contribution"
import "monaco-editor/esm/vs/basic-languages/handlebars/handlebars.contribution"
import "monaco-editor/esm/vs/basic-languages/razor/razor.contribution"

// Basic languages: tokenizer and colours, no worker. cpp's contribution registers
// plain c as well, which is why there is no separate c import.
import "monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution"
import "monaco-editor/esm/vs/basic-languages/python/python.contribution"
import "monaco-editor/esm/vs/basic-languages/go/go.contribution"
import "monaco-editor/esm/vs/basic-languages/rust/rust.contribution"
import "monaco-editor/esm/vs/basic-languages/java/java.contribution"
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution"
import "monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution"
import "monaco-editor/esm/vs/basic-languages/php/php.contribution"
import "monaco-editor/esm/vs/basic-languages/ruby/ruby.contribution"
import "monaco-editor/esm/vs/basic-languages/shell/shell.contribution"
import "monaco-editor/esm/vs/basic-languages/powershell/powershell.contribution"
import "monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution"
import "monaco-editor/esm/vs/basic-languages/xml/xml.contribution"
import "monaco-editor/esm/vs/basic-languages/sql/sql.contribution"
import "monaco-editor/esm/vs/basic-languages/ini/ini.contribution"
import "monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile.contribution"

import * as tsGrammar from "monaco-editor/esm/vs/basic-languages/typescript/typescript.js"
import * as jsGrammar from "monaco-editor/esm/vs/basic-languages/javascript/javascript.js"
import * as cssGrammar from "monaco-editor/esm/vs/basic-languages/css/css.js"
import * as scssGrammar from "monaco-editor/esm/vs/basic-languages/scss/scss.js"
import * as lessGrammar from "monaco-editor/esm/vs/basic-languages/less/less.js"
import { loader } from "@monaco-editor/react"
import { LARGE_CSS, LARGE_JS, LARGE_JSON, LARGE_JSON_GRAMMAR, LARGE_LESS, LARGE_SCSS, LARGE_TS } from "./monacoLanguages"
import { THEMES, resolveTheme, type ThemeId } from "./themes"
import { monacoThemeData } from "./monacoTheme"
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker"
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker"
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker"
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker"
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker"

const globalSelf = globalThis as typeof globalThis & { MonacoEnvironment?: monaco.Environment }

globalSelf.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
        switch (label) {
            case "json":
                return new JsonWorker()
            case "css":
            case "scss":
            case "less":
                return new CssWorker()
            case "html":
            case "handlebars":
            case "razor":
                return new HtmlWorker()
            case "typescript":
            case "javascript":
                return new TsWorker()
            default:
                return new EditorWorker()
        }
    }
}

// Define a Monaco theme per app theme, derived from its palette + xterm colors.
// Each theme needs its own `monacoId`: one id shared by two themes means the
// later definition silently replaces the earlier (Slate's palette under Sumi).
// These carry each theme's default accent; applyMonacoTheme re-defines the one
// in use with the accent that actually resolves.
for (const t of Object.values(THEMES)) monaco.editor.defineTheme(t.monacoId, monacoThemeData(t))

/**
 * Re-define the active theme under the user's accent and apply it. The editor's
 * `theme` prop only re-applies when the id changes, and an accent change keeps
 * the id, so this calls setTheme itself.
 */
export function applyMonacoTheme(themeId: ThemeId, accent?: string): void {
    const t = resolveTheme(themeId)
    monaco.editor.defineTheme(t.monacoId, monacoThemeData(t, accent))
    monaco.editor.setTheme(t.monacoId)
}

// Large scripts get the TypeScript/JavaScript COLOURS under an id the
// TypeScript worker does not attach to. The worker takes every "typescript"
// model the moment it exists and holds its AST and program: a 1.9 MB .ts cost
// ~170 MB there (a same-size .log, 3 MB), and turning diagnostics off did not
// help - the model was synced before any option could apply. See isBigScript.
// The CSS and JSON workers cost the same way (1.9 MB: +210 and +75 MB); scss
// and less feed the CSS worker too. Those three keep their basic grammars;
// JSON's tokenizer is private to its service, so it gets a small one, and the
// brackets/quotes of the JSON service's config.
for (const [id, g] of [
    [LARGE_TS, tsGrammar],
    [LARGE_JS, jsGrammar],
    [LARGE_CSS, cssGrammar],
    [LARGE_SCSS, scssGrammar],
    [LARGE_LESS, lessGrammar]
] as const) {
    monaco.languages.register({ id })
    monaco.languages.setMonarchTokensProvider(id, g.language as monaco.languages.IMonarchLanguage)
    monaco.languages.setLanguageConfiguration(id, g.conf as monaco.languages.LanguageConfiguration)
}
monaco.languages.register({ id: LARGE_JSON })
monaco.languages.setMonarchTokensProvider(LARGE_JSON, LARGE_JSON_GRAMMAR as monaco.languages.IMonarchLanguage)
monaco.languages.setLanguageConfiguration(LARGE_JSON, {
    brackets: [
        ["{", "}"],
        ["[", "]"]
    ],
    autoClosingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: '"', close: '"', notIn: ["string"] }
    ]
})

loader.config({ monaco })

export { monaco }
