import { describe, it, expect, vi } from "vitest"
import { execFileSync } from "child_process"
import { mkdtempSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// gitHeadline.test.ts scripts git's output; this one runs the real binary, so
// the for-each-ref format string and the exit codes it relies on are checked
// against git itself rather than against what the test author believed.
vi.mock("electron", () => ({ app: { getPath: () => tmpdir() }, dialog: {}, BrowserWindow: class {} }))
const { readHeadline } = await import("../src/main/gitHeadline")

const hasGit = ((): boolean => {
    try {
        execFileSync("git", ["--version"], { windowsHide: true })
        return true
    } catch {
        return false
    }
})()

const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8" })

function repo(): string {
    const d = mkdtempSync(join(tmpdir(), "headline-real-"))
    run(d, "init", "-q", "-b", "main")
    run(d, "config", "user.email", "t@example.invalid")
    run(d, "config", "user.name", "t")
    run(d, "config", "commit.gpgsign", "false")
    return d
}
function commit(d: string, msg: string): void {
    writeFileSync(join(d, "f.txt"), msg)
    run(d, "add", ".")
    run(d, "commit", "-q", "-m", msg)
}

describe.skipIf(!hasGit)("readHeadline against real git", () => {
    it("a plain folder is not-repo", async () => {
        expect(await readHeadline(mkdtempSync(join(tmpdir(), "headline-plain-")))).toEqual({ kind: "not-repo" })
    })

    it("an empty repo is a branch with no commits", async () => {
        expect(await readHeadline(repo())).toEqual({
            kind: "ok",
            head: { branch: "main", upstream: { kind: "n/a" }, last: null }
        })
    })

    it("a committed branch with no upstream", async () => {
        const d = repo()
        commit(d, "first")
        const r = await readHeadline(d)
        expect(r.kind).toBe("ok")
        if (r.kind !== "ok") return
        expect(r.head.branch).toBe("main")
        expect(r.head.upstream).toEqual({ kind: "none" })
        expect(r.head.last?.subject).toBe("first")
        expect(Math.abs(Date.now() - r.head.last!.at)).toBeLessThan(5 * 60_000)
    })

    it("ahead/behind a local upstream, read without any fetch", async () => {
        const d = repo()
        commit(d, "base")
        run(d, "branch", "up")
        commit(d, "mine 1")
        commit(d, "mine 2")
        run(d, "branch", "--set-upstream-to=up")
        const r = await readHeadline(d)
        expect(r.kind === "ok" && r.head.upstream).toEqual({ kind: "tracking", name: "up", ahead: 2, behind: 0 })
    })

    it("a detached HEAD", async () => {
        const d = repo()
        commit(d, "one")
        commit(d, "two")
        run(d, "checkout", "-q", "--detach", "HEAD~1")
        const r = await readHeadline(d)
        expect(r.kind).toBe("ok")
        if (r.kind !== "ok") return
        expect(r.head.branch).toBeNull()
        expect(r.head.detachedAt).toMatch(/^[0-9a-f]{4,}$/)
        expect(r.head.last?.subject).toBe("one")
    })
})
