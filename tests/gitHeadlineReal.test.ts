import { describe, it, expect, vi, beforeAll } from "vitest"
import { execFileSync } from "child_process"
import { cpSync, mkdtempSync } from "fs"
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

// Every git process is slow to start on a busy machine, so the history is
// built once and copied. A normal run takes well under a second per test; the
// limit only stops a hang. It is generous because the shared setup failing would
// fail every test here (20 s was seen to be too short on an overloaded machine).
const REAL_GIT_MS = 60_000

function emptyRepo(): string {
    const d = mkdtempSync(join(tmpdir(), "headline-real-"))
    run(d, "init", "-q", "-b", "main")
    return d
}
function commit(d: string, msg: string): void {
    run(d, "-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false",
        "commit", "-q", "--allow-empty", "-m", msg)
}

/** main holds one, two, three; the branch `up` stays at one. Never changed by a test. */
let template = ""
function repo(): string {
    const d = mkdtempSync(join(tmpdir(), "headline-real-"))
    cpSync(template, d, { recursive: true })
    return d
}

describe.skipIf(!hasGit)("readHeadline against real git", { timeout: REAL_GIT_MS }, () => {
    beforeAll(() => {
        template = emptyRepo()
        commit(template, "one")
        run(template, "branch", "up")
        commit(template, "two")
        commit(template, "three")
    }, REAL_GIT_MS)

    it("a plain folder is not-repo", async () => {
        expect(await readHeadline(mkdtempSync(join(tmpdir(), "headline-plain-")))).toEqual({ kind: "not-repo" })
    })

    it("an empty repo is a branch with no commits", async () => {
        expect(await readHeadline(emptyRepo())).toEqual({
            kind: "ok",
            head: { branch: "main", upstream: { kind: "n/a" }, last: null }
        })
    })

    it("a committed branch with no upstream", async () => {
        const r = await readHeadline(repo())
        expect(r.kind).toBe("ok")
        if (r.kind !== "ok") return
        expect(r.head.branch).toBe("main")
        expect(r.head.upstream).toEqual({ kind: "none" })
        expect(r.head.last?.subject).toBe("three")
        expect(Math.abs(Date.now() - r.head.last!.at)).toBeLessThan(5 * 60_000)
    })

    it("ahead/behind a local upstream, read without any fetch", async () => {
        const d = repo()
        run(d, "branch", "--set-upstream-to=up")
        const r = await readHeadline(d)
        expect(r.kind === "ok" && r.head.upstream).toEqual({ kind: "tracking", name: "up", ahead: 2, behind: 0 })
    })

    it("a detached HEAD", async () => {
        const d = repo()
        run(d, "checkout", "-q", "--detach", "HEAD~1")
        const r = await readHeadline(d)
        expect(r.kind).toBe("ok")
        if (r.kind !== "ok") return
        expect(r.head.branch).toBeNull()
        expect(r.head.detachedAt).toMatch(/^[0-9a-f]{4,}$/)
        expect(r.head.last?.subject).toBe("two")
    })
})
