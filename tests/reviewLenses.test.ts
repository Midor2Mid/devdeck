import { describe, it, expect } from "vitest"
import { LENSES, reviewPrompt, DEFAULT_LENSES, lensesFor } from "../src/renderer/src/reviewLenses"

describe("reviewLenses", () => {
    it("exposes lenses with unique ids and non-empty labels/focus", () => {
        expect(LENSES.length).toBeGreaterThanOrEqual(3)
        const ids = LENSES.map((l) => l.id)
        expect(new Set(ids).size).toBe(ids.length)
        for (const l of LENSES) {
            expect(l.label).toBeTruthy()
            expect(l.focus).toBeTruthy()
        }
    })

    it("includes correctness, security and a .NET lens", () => {
        const ids = LENSES.map((l) => l.id)
        expect(ids).toContain("correctness")
        expect(ids).toContain("security")
        expect(ids).toContain("dotnet")
    })

    it("DEFAULT_LENSES are all valid lens ids", () => {
        const ids = new Set(LENSES.map((l) => l.id))
        for (const d of DEFAULT_LENSES) expect(ids.has(d)).toBe(true)
    })

    it("reviewPrompt embeds the lens focus, a git diff instruction and a file:line ask", () => {
        const lens = LENSES.find((l) => l.id === "security")!
        const p = reviewPrompt(lens)
        expect(p).toContain(lens.focus)
        expect(p.toLowerCase()).toContain("git diff")
        expect(p.toLowerCase()).toContain("file:line")
    })
})

describe("lensesFor", () => {
    const ids = (paths: string[] | null): string[] => lensesFor(paths).map((l) => l.id)

    it("drops the .NET lens when no .NET file changed", () => {
        expect(ids(["server.js", "src/app.tsx"])).not.toContain("dotnet")
    })

    it("offers the .NET lens when a .NET file changed", () => {
        expect(ids(["src/App.cs"])).toContain("dotnet")
        expect(ids(["Api/Api.csproj"])).toContain("dotnet")
        expect(ids(["Views/Index.cshtml"])).toContain("dotnet")
    })

    it("offers every lens when the file list could not be read", () => {
        expect(ids(null)).toEqual(LENSES.map((l) => l.id))
    })

    it("keeps the language-neutral lenses for any change set", () => {
        for (const id of ["correctness", "security", "performance", "tests"]) expect(ids(["a.py"])).toContain(id)
    })
})
