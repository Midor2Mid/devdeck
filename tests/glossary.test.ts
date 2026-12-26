import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { GLOSSARY, glossaryTip } from "../src/renderer/src/glossary"

describe("glossary", () => {
    it("has unique ids and words", () => {
        expect(new Set(GLOSSARY.map((t) => t.id)).size).toBe(GLOSSARY.length)
        expect(new Set(GLOSSARY.map((t) => t.word)).size).toBe(GLOSSARY.length)
    })

    it("keeps every explanation to one short line", () => {
        for (const t of GLOSSARY) {
            expect(t.means).not.toContain("\n")
            expect(t.means.length).toBeLessThanOrEqual(150)
        }
    })

    it("covers the words a first-run user could not decode", () => {
        for (const id of ["mission", "liveboard", "lenses", "dispatch", "pipelines", "worktree", "bypass"]) {
            expect(() => glossaryTip(id)).not.toThrow()
        }
    })

    it("throws on an unknown id rather than rendering a blank tip", () => {
        expect(() => glossaryTip("nope")).toThrow()
    })

    it("every glossaryTip call site names a real term", () => {
        // A typo at a call site would throw at render; catch it here instead.
        const dir = join(__dirname, "../src/renderer/src/components")
        const ids = new Set(GLOSSARY.map((t) => t.id))
        for (const f of readdirSync(dir).filter((n) => n.endsWith(".tsx"))) {
            const src = readFileSync(join(dir, f), "utf8")
            for (const m of src.matchAll(/glossaryTip\("([^"]+)"\)/g)) expect(ids, `${f}: ${m[1]}`).toContain(m[1])
        }
    })
})
