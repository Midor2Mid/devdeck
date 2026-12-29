import { describe, it, expect } from "vitest"
import { grepFailure, mergeGreps, parseGitGrep, parseGitGrepCapped } from "../src/main/search"

describe("parseGitGrep", () => {
    it("parses path:line:text lines", () => {
        const out = parseGitGrep("src/a.ts:12:const x = 1\nsrc/b.ts:3:hello", 50)
        expect(out).toEqual([
            { file: "src/a.ts", line: 12, text: "const x = 1" },
            { file: "src/b.ts", line: 3, text: "hello" }
        ])
    })

    it("keeps colons that appear in the matched text", () => {
        const out = parseGitGrep("src/a.ts:7:const url = http://x:8080/y", 50)
        expect(out[0]).toEqual({ file: "src/a.ts", line: 7, text: "const url = http://x:8080/y" })
    })

    it("normalizes backslashes in the path to forward slashes", () => {
        const out = parseGitGrep("src\\main\\a.ts:1:hi", 50)
        expect(out[0].file).toBe("src/main/a.ts")
    })

    it("skips blank and malformed lines", () => {
        const out = parseGitGrep("\nnotavalidline\nsrc/a.ts:1:ok\n", 50)
        expect(out).toEqual([{ file: "src/a.ts", line: 1, text: "ok" }])
    })

    it("caps at maxPerProject", () => {
        const lines = Array.from({ length: 10 }, (_, i) => `f${i}.ts:1:x`).join("\n")
        expect(parseGitGrep(lines, 3)).toHaveLength(3)
    })

    it("clamps very long match text to 300 chars", () => {
        const long = "a".repeat(500)
        expect(parseGitGrep(`f.ts:1:${long}`, 50)[0].text).toHaveLength(300)
    })
})

describe("grepProject (real git)", () => {
    // Builds throwaway folders: a repo with a never-committed file and an
    // ignored one, and a plain folder that is not a repo at all.
    const fs = require("fs") as typeof import("fs")
    const os = require("os") as typeof import("os")
    const path = require("path") as typeof import("path")
    const { execFileSync } = require("child_process") as typeof import("child_process")
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "devdeck-search-"))
    const repo = path.join(root, "repo")
    const plain = path.join(root, "plain")
    fs.mkdirSync(repo)
    fs.mkdirSync(plain)
    execFileSync("git", ["init", "-q"], { cwd: repo })
    fs.writeFileSync(path.join(repo, "new.txt"), "needle here\n")
    fs.writeFileSync(path.join(repo, "secret.txt"), "needle hidden\n")
    fs.writeFileSync(path.join(repo, ".gitignore"), "secret.txt\n")
    fs.writeFileSync(path.join(plain, "notes.txt"), "a needle\n")

    it("finds files that were never committed, but not ignored ones", async () => {
        const { grepProject } = await import("../src/main/search")
        const { hits, skipped } = await grepProject({ id: "r", name: "repo", path: repo }, "needle")
        expect(hits.map((h) => h.file)).toEqual(["new.txt"])
        expect(skipped).toBeNull()
    })

    it("searches a folder that is not a git repo", async () => {
        const { grepProject } = await import("../src/main/search")
        const { hits } = await grepProject({ id: "p", name: "plain", path: plain }, "needle")
        expect(hits.map((h) => h.file)).toEqual(["notes.txt"])
    })

    it("says a missing folder could not be searched, rather than that it has no matches", async () => {
        const { grepProject } = await import("../src/main/search")
        const r = await grepProject({ id: "g", name: "gone", path: path.join(root, "gone") }, "needle")
        expect(r).toEqual({ hits: [], skipped: "folder not found", capped: false })
    })
})

describe("grepFailure", () => {
    it("treats git's own no-match exit as a search that ran", () => {
        expect(grepFailure({ code: 1, stdout: "" })).toBeNull()
        expect(grepFailure({ code: 0, stdout: "a:1:x" })).toBeNull()
    })
    it("names each failure", () => {
        expect(grepFailure({ code: -1, stdout: "", killed: true })).toBe("git timed out")
        expect(grepFailure({ code: -1, stdout: "", notFound: true })).toBe("git not found")
        expect(grepFailure({ code: 128, stdout: "" })).toBe("git couldn't read it")
    })
    it("keeps what an overflowing search delivered", () => {
        expect(grepFailure({ code: -1, stdout: "a:1:x", overflow: true })).toBeNull()
    })
})

describe("parseGitGrepCapped", () => {
    it("says when the cap cut a further match", () => {
        const lines = Array.from({ length: 4 }, (_, i) => `f${i}.ts:1:x`).join("\n")
        expect(parseGitGrepCapped(lines, 3).capped).toBe(true)
        expect(parseGitGrepCapped(lines, 4).capped).toBe(false)
    })
})

describe("mergeGreps", () => {
    const hit = (projectId: string) => ({ projectId, projectName: projectId, file: "f", absPath: "/f", line: 1, text: "x" })
    it("carries every skipped and capped project by name", () => {
        const r = mergeGreps(
            [{ name: "api" }, { name: "demo" }, { name: "web" }],
            [
                { hits: [hit("api")], skipped: null, capped: true },
                { hits: [], skipped: "git timed out", capped: false },
                { hits: [hit("web")], skipped: null, capped: false }
            ]
        )
        expect(r.hits).toHaveLength(2)
        expect(r.skipped).toEqual([{ name: "demo", reason: "git timed out" }])
        expect(r.capped).toEqual(["api"])
        expect(r.totalCapped).toBe(false)
    })
    it("flags the total cap", () => {
        const r = mergeGreps([{ name: "a" }], [{ hits: [hit("a"), hit("a"), hit("a")], skipped: null, capped: false }], 2)
        expect(r.hits).toHaveLength(2)
        expect(r.totalCapped).toBe(true)
    })
})
