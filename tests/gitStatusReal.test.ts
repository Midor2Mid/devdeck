import { describe, it, expect, vi, beforeEach } from "vitest"
import { execFileSync } from "child_process"
import { appendFileSync, mkdtempSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// The mocked tests script git's output; this one runs the real binary, so the
// porcelain header and config formats gitStatus/getIdentity parse are checked
// against git itself. execFile is wrapped, not replaced: every git process
// gitStatus starts is counted, because the point of the change under test is
// how many there are (each is 50-70 ms of process creation on Windows).
const spawned = vi.hoisted(() => ({ args: [] as string[][] }))
vi.mock("child_process", async (importOriginal) => {
    const real = await importOriginal<typeof import("child_process")>()
    return {
        ...real,
        execFile: (...a: Parameters<typeof real.execFile>) => {
            spawned.args.push([...((a[1] as string[]) ?? [])])
            return (real.execFile as (...x: unknown[]) => unknown)(...a)
        }
    }
})
const { gitStatus, getIdentity, parseHeaderBranch, parseConfigZ } = await import("../src/main/git")

const hasGit = ((): boolean => {
    try {
        execFileSync("git", ["--version"], { windowsHide: true })
        return true
    } catch {
        return false
    }
})()

const run = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })

// Generous: every git process is slow to start on a loaded machine.
const REAL_GIT_MS = 60_000

function repo(): string {
    const d = mkdtempSync(join(tmpdir(), "status-real-"))
    run(d, "init", "-q", "-b", "main")
    return d
}
function commit(d: string, msg: string): void {
    run(d, "-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false",
        "commit", "-q", "--allow-empty", "-m", msg)
}
/** The subcommand of each git process gitStatus/getIdentity started, hardening `-c` pairs skipped. */
function subcommands(): string[] {
    return spawned.args.map((a) => {
        let i = 0
        while (a[i] === "-c") i += 2
        return a[i]
    })
}

beforeEach(() => {
    spawned.args = []
})

describe.runIf(hasGit)("gitStatus against real git", () => {
    it("reads branch, count and no upstream from one status call", async () => {
        const d = repo()
        commit(d, "one")
        writeFileSync(join(d, "a.txt"), "a")
        writeFileSync(join(d, "b.txt"), "b")
        const g = await gitStatus(d)
        expect(g).toEqual({ isRepo: true, branch: "main", changes: 2, upstream: "", ahead: 0, behind: 0 })
        // The filter-driver query, then status. No rev-parse.
        expect(subcommands()).toEqual(["config", "status"])
    }, REAL_GIT_MS)

    it("answers HEAD for a detached HEAD, as rev-parse --abbrev-ref did", async () => {
        const d = repo()
        commit(d, "one")
        run(d, "checkout", "-q", "--detach")
        expect(run(d, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("HEAD")
        const g = await gitStatus(d)
        expect(g).toEqual({ isRepo: true, branch: "HEAD", changes: 0, upstream: "", ahead: 0, behind: 0 })
        expect(subcommands()).toEqual(["config", "status"])
    }, REAL_GIT_MS)

    it("flags a repo with no commits as unborn, untracked files or not", async () => {
        const d = repo()
        writeFileSync(join(d, "new.txt"), "x")
        const g = await gitStatus(d)
        expect(g).toEqual({ isRepo: false, branch: "", changes: 0, upstream: "", ahead: 0, behind: 0, unborn: true })
        expect(subcommands()).toEqual(["config", "status"])
    }, REAL_GIT_MS)

    it("reads ahead/behind and keeps the branch name whole", async () => {
        const d = repo()
        commit(d, "base")
        // Allowed in a ref: `/ . @ # { }` and non-ASCII. Not allowed: `..`.
        const weird = "café/x.y@z#1{w}"
        run(d, "checkout", "-q", "-b", weird)
        commit(d, "mine")
        run(d, "checkout", "-q", "main")
        commit(d, "theirs-1")
        commit(d, "theirs-2")
        run(d, "checkout", "-q", weird)
        run(d, "branch", "-q", "--set-upstream-to=main")
        const g = await gitStatus(d)
        expect(g).toEqual({ isRepo: true, branch: weird, changes: 0, upstream: "main", ahead: 1, behind: 2 })
    }, REAL_GIT_MS)

    it("relies on git refusing `...` in a branch name, which makes the header unambiguous", () => {
        const d = repo()
        commit(d, "one")
        expect(() => run(d, "branch", "a...b")).toThrow()
        expect(() => run(d, "branch", "a..b")).toThrow()
    }, REAL_GIT_MS)

    it("resolves a plain folder from status's first error, with no extra spawn", async () => {
        const d = mkdtempSync(join(tmpdir(), "status-plain-"))
        // A localised git must not turn this into the fallback path: the call
        // is pinned to English. (Inert if this git ships no translations.)
        const saved = { LANGUAGE: process.env.LANGUAGE, LC_ALL: process.env.LC_ALL }
        process.env.LANGUAGE = "de"
        process.env.LC_ALL = "de_DE.UTF-8"
        try {
            const g = await gitStatus(d)
            expect(g).toEqual({ isRepo: false, branch: "", changes: 0, upstream: "", ahead: 0, behind: 0 })
        } finally {
            for (const [k, v] of Object.entries(saved)) {
                if (v === undefined) delete process.env[k]
                else process.env[k] = v
            }
        }
        // Was rev-parse + rev-parse --is-inside-work-tree: two. Still two.
        expect(subcommands()).toEqual(["config", "status"])
    }, REAL_GIT_MS)

    it("still reports a folder that is gone as unknown, not clean", async () => {
        const g = await gitStatus(join(tmpdir(), "status-gone-" + Date.now()))
        expect(g.isRepo).toBe(false)
        expect(g.changes).toBeNull()
        expect(g.gitMissing).toBeUndefined()
    }, REAL_GIT_MS)
})

describe.runIf(hasGit)("getIdentity against real git", () => {
    /** What the three `config --local --get` calls it replaced would have answered. */
    const viaGet = (d: string, key: string): string => {
        try {
            return run(d, "config", "--local", "--get", key).trim()
        } catch {
            return ""
        }
    }
    const expected = (d: string): { name: string; email: string; sshCommand: string } => ({
        name: viaGet(d, "user.name"),
        email: viaGet(d, "user.email"),
        sshCommand: viaGet(d, "core.sshCommand")
    })

    it("answers all empty with no identity set, in one spawn", async () => {
        const d = repo()
        expect(await getIdentity(d)).toEqual({ name: "", email: "", sshCommand: "" })
        expect(expected(d)).toEqual({ name: "", email: "", sshCommand: "" })
        expect(subcommands()).toEqual(["config"])
    }, REAL_GIT_MS)

    it("answers all empty outside a repo", async () => {
        const d = mkdtempSync(join(tmpdir(), "identity-plain-"))
        expect(await getIdentity(d)).toEqual({ name: "", email: "", sshCommand: "" })
    }, REAL_GIT_MS)

    it("matches --get for a partial identity", async () => {
        const d = repo()
        run(d, "config", "--local", "user.email", "only@example.com")
        expect(await getIdentity(d)).toEqual(expected(d))
        expect((await getIdentity(d)).name).toBe("")
    }, REAL_GIT_MS)

    it("matches --get for spaces, quoting, mixed-case keys and a repeated key", async () => {
        const d = repo()
        appendFileSync(
            join(d, ".git", "config"),
            "[User]\n\tName = First Name\n\tEMAIL = \" padded@example.com \"\n" +
                "[core]\n\tsshCommand = ssh -i \"C:/keys/my key\" -o IdentitiesOnly=yes\n" +
                "[user]\n\tname = Second Name  \n" +
                "[user \"sub\"]\n\tname = not-me\n"
        )
        const id = await getIdentity(d)
        expect(id).toEqual(expected(d))
        expect(id.name).toBe("Second Name")
        expect(id.email).toBe("padded@example.com")
    }, REAL_GIT_MS)
})

describe("parseHeaderBranch", () => {
    it("reads each header shape", () => {
        expect(parseHeaderBranch("## main")).toBe("main")
        expect(parseHeaderBranch("## main...origin/main [ahead 1, behind 2]")).toBe("main")
        expect(parseHeaderBranch("## main...origin/main [gone]")).toBe("main")
        expect(parseHeaderBranch("## HEAD (no branch)")).toBe("HEAD")
        expect(parseHeaderBranch("## No commits yet on main")).toBeNull()
        expect(parseHeaderBranch("## No commits yet on main...origin/main [gone]")).toBeNull()
        expect(parseHeaderBranch("## Initial commit on master")).toBeNull()
        expect(parseHeaderBranch("## feat/x\r")).toBe("feat/x")
    })
})

describe("parseConfigZ", () => {
    it("splits on NUL then the first newline; a later value wins", () => {
        const m = parseConfigZ("user.name\nA\0user.email\nline1\nline2\0user.name\n B \0flag\0")
        expect(m.get("user.name")).toBe("B")
        expect(m.get("user.email")).toBe("line1\nline2")
        expect(m.get("flag")).toBe("")
    })
})
