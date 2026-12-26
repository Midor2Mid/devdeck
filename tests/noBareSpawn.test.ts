import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "fs"
import { join, relative } from "path"

/**
 * Regression guard for audit2 security findings 1 and 2. A bare program name
 * passed to execFile/spawn is looked up in the cwd before PATH on Windows, so
 * a project folder (or main's cwd) can choose the binary. Every spawn in
 * src/main must name its program by a computed absolute path: git through
 * gitExec.ts, System32 tools through system32Exe(), others through
 * findOnPath(). A string literal as the program is the defect, whatever the
 * name, so this rejects every literal rather than a list of known names.
 */
const SPAWN_LITERAL = /\b(?:execFile|execFileSync|spawn|spawnSync|exec|execSync|fork|spawnFn|spawnSyncFn|execFileFn|execFn)\s*\(\s*(["'`])([^"'`]*)\1/g

function sources(dir: string): string[] {
    const out: string[] = []
    for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) out.push(...sources(p))
        else if (/\.tsx?$/.test(name)) out.push(p)
    }
    return out
}

describe("no bare program names spawned from main", () => {
    const root = join(__dirname, "..", "src", "main")

    it("the scan itself catches the shapes it is meant to", () => {
        for (const bad of [
            'execFile("git", ["status"])',
            "spawn(\n    'tasklist',\n    [])",
            "spawnSync(`taskkill`, [])",
            'execFile(\n            "git",\n            args,',
            'spawnSyncFn("taskkill", [])',
            'spawnFn("taskkill", [])'
        ]) {
            SPAWN_LITERAL.lastIndex = 0
            expect(SPAWN_LITERAL.test(bad), bad).toBe(true)
        }
        SPAWN_LITERAL.lastIndex = 0
        expect(SPAWN_LITERAL.test("execFile(bin, args)")).toBe(false)
    })

    it("src/main spawns no string-literal program", () => {
        const hits: string[] = []
        for (const file of sources(root)) {
            const text = readFileSync(file, "utf8")
            for (const m of text.matchAll(SPAWN_LITERAL)) {
                const line = text.slice(0, m.index).split("\n").length
                hits.push(`${relative(root, file)}:${line} ${m[2]}`)
            }
        }
        expect(hits).toEqual([])
    })
})
