import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BUNDLED_LANGUAGES, LANG, LARGE_JSON_GRAMMAR, editorLanguage, langFor } from "../src/renderer/src/monacoLanguages"

const root = join(__dirname, "..")

/**
 * monaco-editor ships 83 basic languages plus 4 language services. Bundling the
 * lot costs ~98MB of the artifact, so monaco-setup imports only the contributions
 * this app can actually ask for. The hazard that creates: adding an extension to
 * EditorPanel's LANG map without bundling its language silently degrades that file
 * type to plaintext, with no error anywhere. These tests are that guard.
 */
describe("every language the app can request is bundled", () => {
    it("covers EditorPanel's extension map", () => {
        const missing = [...new Set(Object.values(LANG))].filter(
            (lang) => lang !== "plaintext" && !BUNDLED_LANGUAGES.includes(lang)
        )
        expect(missing).toEqual([])
    })

    // The two panels that asked for a language outside LANG - ApiPanel (from the
    // response content-type) and DbPanel (hardcoded `sql`) - were deleted by D1,
    // so their half of this guard went with them. `LANG` above is now the only
    // way the app names a language, and the first test covers all of it.

    it("every claimed language is REGISTERED by a contribution the setup imports", () => {
        // The old guard trusted a hand-kept list of "derived" ids (javascript via the
        // typescript service, scss via css...). That belief was wrong - in monaco
        // 0.52 only the json service registers its own id - and every .js/.ts/.css
        // /.html file rendered in one colour while this test passed. So read what
        // the imported files actually register instead of what we think they do.
        const setup = readFileSync(join(root, "src/renderer/src/monaco-setup.ts"), "utf8")
        const imports = [...setup.matchAll(/^import "(monaco-editor\/esm\/[^"]+\.contribution)"/gm)].map(
            (m) => m[1]
        )
        const registered = new Set<string>()
        for (const spec of imports) {
            const src = readFileSync(join(root, "node_modules", `${spec}.js`), "utf8")
            // registerLanguage({ id: "x" ... }) for basic languages, languages.register({ id: "json" ... }) for json
            for (const m of src.matchAll(/register(?:Language)?\(\{\s*id:\s*"([\w-]+)"/g)) registered.add(m[1])
        }
        expect(BUNDLED_LANGUAGES.filter((lang) => !registered.has(lang))).toEqual([])
    })

    it("imports all four rich services", () => {
        // Dropping one of these costs completions and diagnostics, not just colour.
        const setup = readFileSync(join(root, "src/renderer/src/monaco-setup.ts"), "utf8")
        for (const svc of ["typescript", "json", "css", "html"]) {
            expect(setup).toContain(`vs/language/${svc}/monaco.contribution`)
        }
    })

    it("does not pull in the full editor bundle, which would defeat the point", () => {
        // `from "monaco-editor"` resolves to editor.main.js, which imports every
        // language. The subset only holds while the entry is editor.api.
        const setup = readFileSync(join(root, "src/renderer/src/monaco-setup.ts"), "utf8")
        expect(setup).not.toMatch(/from "monaco-editor"/)
        expect(setup).toContain("monaco-editor/esm/vs/editor/editor.api")
    })
})

describe("langFor", () => {
    it("maps an extension to its language", () => {
        expect(langFor("main.py")).toBe("python")
        expect(langFor("Dockerfile.dockerfile")).toBe("dockerfile")
    })

    it("falls back to plaintext rather than guessing", () => {
        expect(langFor("notes.xyz")).toBe("plaintext")
        expect(langFor("noextension")).toBe("plaintext")
    })
})

describe("BUNDLED_LANGUAGES is honest about what it claims", () => {
    it("includes the ids the services register, not just the folder names", () => {
        // cpp's contribution registers plain c, so it must be claimable with no
        // "c" import line of its own.
        for (const id of ["scss", "less", "c", "javascript"]) {
            expect(BUNDLED_LANGUAGES).toContain(id)
        }
    })

    it("does not claim a language monaco was never asked to load", () => {
        for (const id of ["abap", "elixir", "postiats", "freemarker2", "swift"]) {
            expect(BUNDLED_LANGUAGES).not.toContain(id)
        }
    })
})

describe("editorLanguage", () => {
    it("moves only large TS/JS to the colour-only ids", () => {
        expect(editorLanguage("a.ts", true)).toBe("typescript-large")
        expect(editorLanguage("a.js", true)).toBe("javascript-large")
        expect(editorLanguage("a.ts", false)).toBe("typescript")
        expect(editorLanguage("a.py", true)).toBe(langFor("a.py"))
    })

    it("moves large CSS and JSON off their workers too, and nothing else", () => {
        expect(editorLanguage("a.css", true)).toBe("css-large")
        expect(editorLanguage("a.json", true)).toBe("json-large")
        expect(editorLanguage("a.css", false)).toBe("css")
        expect(editorLanguage("a.json", false)).toBe("json")
        // scss and less feed the CSS worker as well.
        expect(editorLanguage("a.scss", true)).toBe("scss-large")
        expect(editorLanguage("a.less", true)).toBe("less-large")
        expect(editorLanguage("a.scss", false)).toBe("scss")
        expect(editorLanguage("a.md", true)).toBe("markdown")
    })
})

describe("LARGE_JSON_GRAMMAR", () => {
    // First rule that matches at the start, as Monarch tries them.
    const tokenAt = (text: string): string | undefined => {
        for (const [re, token] of LARGE_JSON_GRAMMAR.tokenizer.root as [RegExp, string][]) {
            const m = new RegExp("^(?:" + re.source + ")").exec(text)
            if (m) return token
        }
        return undefined
    }
    it("tells keys from string values", () => {
        expect(tokenAt('"name" : 1')).toBe("string.key.json")
        expect(tokenAt('"a \\"q\\" b",')).toBe("string.value.json")
    })
    it("colours numbers, keywords and punctuation", () => {
        expect(tokenAt("-1.5e3,")).toBe("number.json")
        expect(tokenAt("null}")).toBe("keyword.json")
        expect(tokenAt("{")).toBe("delimiter.json")
    })
})
