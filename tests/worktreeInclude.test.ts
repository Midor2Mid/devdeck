import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest"
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, promises as fsp, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { applyWorktreeInclude, isPlainRelative } from "../src/main/worktreeInclude"
import { addWorktree } from "../src/main/worktrees"
import { removeTree } from "../src/main/removeTree"
import {
    INCLUDE_LIST_MAX_BYTES,
    describeInclude,
    escapeName,
    groupKeyOf,
    literalEntries,
    planBudget,
    type IncludeReport
} from "../src/shared/worktreeInclude"

const git = (args: string[], cwd: string): void => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" })
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`)
}

// Above the 8 s the app itself gives a single git call (worktrees.ts), so on a
// busy machine git's answer decides the test, not the clock.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 })

/** An empty, configured repo: built by git once and copied, which saves each test four git processes. */
let template = ""
beforeAll(() => {
    template = mkdtempSync(join(tmpdir(), "wtinc-template-"))
    git(["init", "--quiet", "-b", "main"], template)
    git(["config", "user.email", "t@t"], template)
    git(["config", "user.name", "t"], template)
    git(["config", "core.autocrlf", "false"], template)
})
afterAll(() => removeTree(template))

let root: string // temp parent: repo, dest and "outside" all live here
let repo: string
let dest: string
let outside: string

/** A repo with `.gitignore` committed; `.worktreeinclude` written per test. */
function makeRepo(gitignore: string, tracked: Record<string, string> = {}): void {
    cpSync(template, repo, { recursive: true })
    writeFileSync(join(repo, ".gitignore"), gitignore)
    for (const [p, c] of Object.entries(tracked)) put(p, c)
    git(["add", "-A"], repo)
    git(["commit", "-qm", "init"], repo)
}

function put(rel: string, content: string, base = repo): void {
    const p = join(base, ...rel.split("/"))
    mkdirSync(join(p, ".."), { recursive: true })
    writeFileSync(p, content)
}

const list = (text: string): void => writeFileSync(join(repo, ".worktreeinclude"), text)
const reasonOf = (r: IncludeReport, path: string): string | undefined => r.skipped.find((s) => s.path === path)?.reason
const copiedPaths = (r: IncludeReport): string[] => r.copied.map((c) => c.path).sort()

/** Every file under a folder, relative, without following links. */
function filesUnder(dir: string): string[] {
    return (readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[]).map((f) => f.split("\\").join("/")).sort()
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wtinc-"))
    repo = join(root, "repo")
    dest = join(root, "dest")
    outside = join(root, "outside")
    mkdirSync(dest)
    mkdirSync(outside)
    writeFileSync(join(outside, "secret.txt"), "OUTSIDE")
})

afterEach(() => {
    // Through removeTree: several tests leave junctions, and a recursive delete
    // that follows one wipes its target (memory: worktree-remove-follows-junctions).
    removeTree(root)
})

describe("no .worktreeinclude", () => {
    it("returns null and writes nothing", async () => {
        makeRepo(".env\n")
        put(".env", "SECRET=1")
        expect(await applyWorktreeInclude(repo, dest)).toBeNull()
        expect(readdirSync(dest)).toEqual([])
    })

    it("leaves addWorktree's result exactly as before", async () => {
        makeRepo(".env\n", { "README.md": "x" })
        put(".env", "SECRET=1")
        const r = await addWorktree(repo, "plain")
        expect(r.ok).toBe(true)
        expect(r).not.toHaveProperty("include")
        expect(existsSync(join(r.path!, ".env"))).toBe(false)
    })
})

describe("what gets copied", () => {
    it("copies matching gitignored files, nested ones included, with their bytes intact", async () => {
        makeRepo(".env\n.local/\n")
        put(".env", "SECRET=1\r\n")
        put(".local/a/settings.json", "{}")
        put(".local/b.txt", "b")
        list(".env\n.local/\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.error).toBeUndefined()
        expect(copiedPaths(r)).toEqual([".env", ".local/"])
        expect(r.copied.find((c) => c.path === ".local/")!.files).toBe(2)
        // Byte-exact: no line-ending translation on the way.
        expect(readFileSync(join(dest, ".env"), "utf8")).toBe("SECRET=1\r\n")
        expect(readFileSync(join(dest, ".local", "a", "settings.json"), "utf8")).toBe("{}")
    })

    it("works through addWorktree and reports it on the result", async () => {
        makeRepo(".env\n", { "README.md": "x" })
        put(".env", "SECRET=1")
        list(".env\n")
        const r = await addWorktree(repo, "with-env")
        expect(r.ok).toBe(true)
        expect(r.include && copiedPaths(r.include)).toEqual([".env"])
        expect(readFileSync(join(r.path!, ".env"), "utf8")).toBe("SECRET=1")
    })

    it("honours gitignore syntax through git, negation included", async () => {
        makeRepo(".env*\n")
        put(".env", "a")
        put(".env.local", "b")
        put(".env.example", "c")
        list(".env*\n!.env.example\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(copiedPaths(r)).toEqual([".env", ".env.local"])
        expect(existsSync(join(dest, ".env.example"))).toBe(false)
    })

    it("refuses an untracked file git does not ignore", async () => {
        makeRepo(".env\n")
        put("notes.txt", "wip")
        list("notes.txt\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied).toEqual([])
        expect(reasonOf(r, "notes.txt")).toMatch(/not ignored by git/)
        expect(existsSync(join(dest, "notes.txt"))).toBe(false)
    })

    it("names a tracked match and a missing entry instead of doing nothing silently", async () => {
        makeRepo(".env\n", { "config.json": "tracked" })
        list("config.json\n.env\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(reasonOf(r, "config.json")).toMatch(/tracked by git/)
        expect(reasonOf(r, ".env")).toMatch(/not found/)
        expect(readdirSync(dest)).toEqual([])
    })

    it("never overwrites a file already in the new tree", async () => {
        makeRepo(".env\n")
        put(".env", "FROM-SOURCE")
        writeFileSync(join(dest, ".env"), "ALREADY-HERE")
        list(".env\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(reasonOf(r, ".env")).toMatch(/already exists/)
        expect(readFileSync(join(dest, ".env"), "utf8")).toBe("ALREADY-HERE")
    })
})

describe("the filesystem boundary", () => {
    it("does not read through a junction to a folder outside the repo", async () => {
        // Git for Windows lists files THROUGH a junction (`linked/secret.txt`),
        // so this is the case the realpath check exists for.
        makeRepo("linked\n")
        symlinkSync(outside, join(repo, "linked"), "junction")
        list("linked\nlinked/\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied).toEqual([])
        expect(filesUnder(dest)).toEqual([])
        expect(r.skipped.some((s) => s.path.startsWith("linked"))).toBe(true)
    })

    it("does not read through a file symlink", async (ctx) => {
        makeRepo("ln.txt\n")
        try {
            symlinkSync(join(outside, "secret.txt"), join(repo, "ln.txt"), "file")
        } catch {
            ctx.skip() // file symlinks need Developer Mode or admin on Windows
        }
        list("ln.txt\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied).toEqual([])
        expect(reasonOf(r, "ln.txt")).toMatch(/link/)
        expect(existsSync(join(dest, "ln.txt"))).toBe(false)
    })

    it("does not write through a junction already in the new tree", async () => {
        // A checked-out tree can contain a tracked link; the copy must not
        // follow it out of the tree.
        makeRepo("cfg/\n")
        put("cfg/app.env", "SECRET")
        const target = join(outside, "landing")
        mkdirSync(target)
        symlinkSync(target, join(dest, "cfg"), "junction")
        list("cfg/\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied).toEqual([])
        expect(reasonOf(r, "cfg/app.env")).toMatch(/link at cfg/)
        expect(readdirSync(target)).toEqual([])
    })

    it("cannot reach outside the repo with ../ or absolute patterns", async () => {
        makeRepo(".env\n")
        list(`../outside/secret.txt\n${outside.split("\\").join("/")}/secret.txt\n/../outside/\n`)
        const before = filesUnder(root)
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied).toEqual([])
        expect(filesUnder(dest)).toEqual([])
        // Nothing was created anywhere else either.
        expect(filesUnder(root)).toEqual(before)
    })

    it("refuses a .worktreeinclude that is itself a link", async (ctx) => {
        makeRepo(".env\n")
        put(".env", "SECRET")
        const real = join(outside, "patterns")
        writeFileSync(real, ".env\n")
        try {
            symlinkSync(real, join(repo, ".worktreeinclude"), "file")
        } catch {
            ctx.skip() // no symlink privilege; the junction variant below still runs
        }
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.error).toMatch(/link/)
        expect(readdirSync(dest)).toEqual([])
    })

    it("refuses a .worktreeinclude that is a junction to a folder", async () => {
        makeRepo(".env\n")
        symlinkSync(outside, join(repo, ".worktreeinclude"), "junction")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.error).toMatch(/link/)
        expect(readdirSync(dest)).toEqual([])
    })

    it("refuses an oversized .worktreeinclude without running it", async () => {
        makeRepo(".env\n")
        put(".env", "SECRET")
        list(".env\n" + "#".repeat(INCLUDE_LIST_MAX_BYTES))
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.error).toMatch(/limit/)
        expect(readdirSync(dest)).toEqual([])
    })
})

describe("the size cap", () => {
    it("skips an oversized folder whole and still copies the small file", async () => {
        makeRepo("big/\n.env\n")
        put(".env", "SECRET")
        for (let i = 0; i < 5; i++) put(`big/f${i}.bin`, "x".repeat(1000))
        list(".env\nbig/\n")
        const r = (await applyWorktreeInclude(repo, dest, { maxBytes: 3000 }))!
        expect(copiedPaths(r)).toEqual([".env"])
        expect(reasonOf(r, "big/")).toMatch(/5 files.*copy limit/)
        // Whole or nothing: no half-copied folder.
        expect(existsSync(join(dest, "big"))).toBe(false)
    })

    it("applies the file-count cap the same way", async () => {
        makeRepo("many/\n.env\n")
        put(".env", "SECRET")
        for (let i = 0; i < 6; i++) put(`many/f${i}`, "x")
        list(".env\nmany/\n")
        const r = (await applyWorktreeInclude(repo, dest, { maxFiles: 5 }))!
        expect(copiedPaths(r)).toEqual([".env"])
        expect(reasonOf(r, "many/")).toMatch(/6 files/)
        expect(existsSync(join(dest, "many"))).toBe(false)
    })
})

describe("review fixes (round 7)", () => {
    afterEach(() => vi.restoreAllMocks())

    it("refuses an over-cap folder without lstat/realpath-ing every file", async () => {
        // The count gate runs before any per-file syscall: vetting 100k files
        // first and refusing them afterwards stalled creation for seconds.
        makeRepo("big/\n.env\n")
        put(".env", "SECRET")
        for (let i = 0; i < 600; i++) put(`big/f${i}`, "x")
        list(".env\nbig/\n")
        const realpath = vi.spyOn(fsp, "realpath")
        const lstat = vi.spyOn(fsp, "lstat")
        const r = (await applyWorktreeInclude(repo, dest, { maxFiles: 100 }))!
        expect(copiedPaths(r)).toEqual([".env"])
        expect(reasonOf(r, "big/")).toMatch(/600 files: over the 100-file copy limit/)
        expect(realpath.mock.calls.length).toBeLessThan(20) // was ~600
        expect(lstat.mock.calls.length).toBeLessThan(20)
        expect(existsSync(join(dest, "big"))).toBe(false)
    })

    it("does not claim a staged-only file is in the new tree", async () => {
        makeRepo(".env\n", { "README.md": "x" })
        put("staged.json", "{}")
        git(["add", "staged.json"], repo)
        list("staged.json\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        const why = reasonOf(r, "staged.json")!
        expect(why).toMatch(/tracked by git; not copied/)
        expect(why).not.toMatch(/already in the new tree/)
    })

    it("escapes bidi and control characters in names it reports", async () => {
        const evil = "a\u202etxt.exe"
        makeRepo("a*\n")
        put(evil, "x")
        list("a*\n")
        const r = (await applyWorktreeInclude(repo, dest))!
        expect(r.copied.map((c) => c.path)).toEqual(["a\\u{202e}txt.exe"])
        expect(describeInclude(r)).not.toMatch(/[\u202e\n]/)
    })

    it("escapeName makes every invisible character visible", () => {
        expect(escapeName("ok.env")).toBe("ok.env")
        expect(escapeName("x\ny\u200bz\u2066")).toBe("x\\u{a}y\\u{200b}z\\u{2066}")
    })
})

describe("pure parts", () => {
    it("isPlainRelative accepts plain paths and refuses every escape form", () => {
        expect(isPlainRelative(".env")).toBe(true)
        expect(isPlainRelative("a/b/c.json")).toBe(true)
        for (const bad of ["", "../x", "a/../../x", "/etc/passwd", "C:/x", "a\\b", "a/./b", "a//b",
            "x.env:stream", "nul", "a/CON.txt", "trail.", "trail ", "a\0b",
            "COM\u00b9", "LPT\u00b2.txt", "CONIN$", "conout$.log", "CLOCK$"]) {
            expect(isPlainRelative(bad), bad).toBe(false)
        }
    })

    it("groupKeyOf takes the top-level entry", () => {
        expect(groupKeyOf(".env")).toBe(".env")
        expect(groupKeyOf("node_modules/a/b.js")).toBe("node_modules")
    })

    it("planBudget fits smallest first and refuses a group whole", () => {
        const { accepted, refused } = planBudget(
            [
                { key: "big", files: 1, bytes: 90 },
                { key: "a", files: 1, bytes: 10 },
                { key: "b", files: 1, bytes: 20 }
            ],
            50,
            100
        )
        expect(accepted.map((g) => g.key)).toEqual(["a", "b"])
        expect(refused.map((g) => g.key)).toEqual(["big"])
    })

    it("literalEntries keeps only exact paths", () => {
        expect(literalEntries("# c\n.env\n/config/local.json\n*.key\n!x\n.vscode/\n\n")).toEqual([
            ".env",
            "config/local.json",
            ".vscode"
        ])
    })

    it("describeInclude names copies, skips and failures", () => {
        expect(
            describeInclude({
                copied: [{ path: ".env", files: 1, bytes: 3 }, { path: ".local/", files: 2, bytes: 4 }],
                skipped: [{ path: "big/", reason: "over the limit" }],
                moreSkipped: 0
            })
        ).toBe(".worktreeinclude: copied .env, .local/ (2 files); skipped big/ (over the limit)")
        expect(describeInclude({ copied: [], skipped: [], moreSkipped: 0, error: "boom" })).toBe(
            ".worktreeinclude not applied: boom"
        )
    })
})
