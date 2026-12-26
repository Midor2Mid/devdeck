import { describe, it, expect, vi, beforeEach } from "vitest"

// The IPC boundary: `git:headline` takes a project id, and main resolves it to
// a registered project's path. projects.ts reads its store through electron's
// userData, so electron is mocked onto a temp dir (as in projects.test.ts), and
// child_process is mocked so every git invocation is recorded and scripted.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path")
    return {
        dir: fs.mkdtempSync(path.join(os.tmpdir(), "headline-")),
        calls: [] as { args: string[]; cwd: string; shell: unknown }[],
        hardening: [] as { config: string[]; env?: NodeJS.ProcessEnv }[],
        // Scripted replies keyed by git subcommand.
        reply: {} as Record<string, { code?: number; stdout?: string; stderr?: string }>
    }
})
vi.mock("electron", () => ({
    app: { getPath: () => h.dir },
    dialog: {},
    BrowserWindow: class {}
}))
vi.mock("child_process", () => ({
    execFile: (
        _cmd: string,
        rawArgs: string[],
        opts: { cwd: string; shell?: unknown; env?: NodeJS.ProcessEnv },
        cb: (e: (Error & { code?: number }) | null, stdout: string, stderr: string) => void
    ): void => {
        // Leading `-c key=value` hardening pairs are checked once below; the
        // scripted replies key on the verb that follows them.
        let args = rawArgs
        while (args[0] === "-c") args = args.slice(2)
        h.hardening.push({ config: rawArgs.slice(0, rawArgs.length - args.length), env: opts.env })
        h.calls.push({ args, cwd: opts.cwd, shell: opts.shell })
        const r = h.reply[args[0]] ?? {}
        if (r.code) {
            const err = Object.assign(new Error("git failed"), { code: r.code })
            cb(err, r.stdout ?? "", r.stderr ?? "")
        } else cb(null, r.stdout ?? "", r.stderr ?? "")
    },
    spawn: (): unknown => ({ on: () => undefined })
}))

const { mkdtempSync } = await import("fs")
const { tmpdir } = await import("os")
const { join } = await import("path")
const { addProjectByPath } = await import("../src/main/projects")
const { headlineForProject, readHeadline, parseUpstream, parseLast, cleanSubject, MAX_SUBJECT } = await import(
    "../src/main/gitHeadline"
)

const repo = mkdtempSync(join(tmpdir(), "headline-repo-"))
const projectId = addProjectByPath(repo).projects.find((p) => p.path === repo)!.id

const NUL = "\0"
const refLine = (branch: string, up: string, track: string, subject: string, secs: string): string =>
    ["refs/heads/" + branch, up, track, subject, secs].join(NUL) + "\n"

beforeEach(() => {
    h.calls = []
    h.hardening = []
    h.reply = {}
})

describe("git:headline - the boundary", () => {
    it("refuses an id that is not a registered project, without running git", async () => {
        await expect(headlineForProject("not-a-project")).rejects.toThrow(/not a registered project/)
        expect(h.calls).toEqual([])
    })

    it("refuses a path posing as an id - the renderer cannot name a directory", async () => {
        await expect(headlineForProject(repo)).rejects.toThrow()
        expect(h.calls).toEqual([])
    })

    it.each([undefined, null, 42, {}, [], "", "x".repeat(201)])("refuses a malformed id %#", async (bad) => {
        await expect(headlineForProject(bad)).rejects.toThrow(/invalid project id/)
        expect(h.calls).toEqual([])
    })

    it("runs git in the registered project's own folder, never through a shell", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = { stdout: refLine("main", "origin/main", "", "init", "1700000000") }
        await headlineForProject(projectId)
        expect(h.calls.length).toBe(2)
        for (const c of h.calls) {
            expect(c.cwd).toBe(repo)
            expect(c.shell).toBeUndefined()
        }
    })

    it("never asks git to touch the network", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = { stdout: refLine("main", "origin/main", "behind 3", "x", "1700000000") }
        await headlineForProject(projectId)
        h.reply["symbolic-ref"] = { code: 1 }
        h.reply["log"] = { stdout: ["abc1234", "x", "1700000000"].join(NUL) + "\n" }
        await headlineForProject(projectId)
        const verbs = h.calls.map((c) => c.args[0])
        for (const v of verbs) expect(["symbolic-ref", "for-each-ref", "log"]).toContain(v)
        expect(verbs).not.toContain("fetch")
    })
})

describe("readHeadline", () => {
    it("reads branch, divergence and last commit in one ref read", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = {
            stdout: refLine("main", "origin/main", "ahead 2, behind 1", "fix: the thing", "1700000000")
        }
        const r = await readHeadline("D:/p")
        expect(r).toEqual({
            kind: "ok",
            head: {
                branch: "main",
                upstream: { kind: "tracking", name: "origin/main", ahead: 2, behind: 1 },
                last: { subject: "fix: the thing", at: 1700000000 * 1000 }
            }
        })
    })

    it("passes a hostile-looking branch name as one argv entry", async () => {
        const evil = "feat/$(rm -rf ~)&calc"
        h.reply["symbolic-ref"] = { stdout: evil + "\n" }
        h.reply["for-each-ref"] = { stdout: refLine(evil, "", "", "x", "1700000000") }
        const r = await readHeadline("D:/p")
        expect(r.kind).toBe("ok")
        expect(h.calls[1].args.at(-1)).toBe("refs/heads/" + evil)
    })

    it("ignores a longer ref that for-each-ref matched as a prefix", async () => {
        // An unborn `feat` while `feat/x` exists: for-each-ref lists feat/x.
        h.reply["symbolic-ref"] = { stdout: "feat\n" }
        h.reply["for-each-ref"] = { stdout: refLine("feat/x", "origin/feat/x", "", "not mine", "1700000000") }
        const r = await readHeadline("D:/p")
        expect(r).toEqual({ kind: "ok", head: { branch: "feat", upstream: { kind: "n/a" }, last: null } })
    })

    it("a branch with no commits yet has no last commit and no upstream answer", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = { stdout: "" }
        const r = await readHeadline("D:/p")
        expect(r).toEqual({ kind: "ok", head: { branch: "main", upstream: { kind: "n/a" }, last: null } })
    })

    it("a detached HEAD names the commit and has no upstream answer", async () => {
        h.reply["symbolic-ref"] = { code: 1 }
        h.reply["log"] = { stdout: ["abc1234", "wip", "1700000000"].join(NUL) + "\n" }
        const r = await readHeadline("D:/p")
        expect(r).toEqual({
            kind: "ok",
            head: {
                branch: null,
                detachedAt: "abc1234",
                upstream: { kind: "n/a" },
                last: { subject: "wip", at: 1700000000 * 1000 }
            }
        })
    })

    it("a plain folder is not-repo", async () => {
        h.reply["symbolic-ref"] = {
            code: 128,
            stderr: "fatal: not a git repository (or any of the parent directories): .git\n"
        }
        expect(await readHeadline("D:/p")).toEqual({ kind: "not-repo" })
    })

    it("any other git failure is unknown, not not-repo and not a branch", async () => {
        h.reply["symbolic-ref"] = { code: 128, stderr: "fatal: unable to read HEAD\n" }
        expect(await readHeadline("D:/p")).toEqual({ kind: "unknown" })
    })

    it("a failed ref read after a good branch read is unknown", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = { code: 128 }
        expect(await readHeadline("D:/p")).toEqual({ kind: "unknown" })
    })

    it("a garbled commit time is unknown rather than an epoch-zero commit", async () => {
        h.reply["symbolic-ref"] = { stdout: "main\n" }
        h.reply["for-each-ref"] = { stdout: refLine("main", "", "", "x", "") }
        expect(await readHeadline("D:/p")).toEqual({ kind: "unknown" })
    })
})

describe("parsers", () => {
    it("parseUpstream reads every track form", () => {
        expect(parseUpstream("", "")).toEqual({ kind: "none" })
        expect(parseUpstream("origin/main", "")).toEqual({ kind: "tracking", name: "origin/main", ahead: 0, behind: 0 })
        expect(parseUpstream("origin/main", "ahead 3")).toMatchObject({ ahead: 3, behind: 0 })
        expect(parseUpstream("origin/main", "behind 4")).toMatchObject({ ahead: 0, behind: 4 })
        expect(parseUpstream("origin/x", "gone")).toEqual({ kind: "gone", name: "origin/x" })
    })

    it("parseLast refuses a missing or non-positive time", () => {
        expect(parseLast(undefined, "1")).toBeNull()
        expect(parseLast("x", "0")).toBeNull()
        expect(parseLast("x", "nope")).toBeNull()
        expect(parseLast("x", "10")).toEqual({ subject: "x", at: 10000 })
    })

    it("cleanSubject strips control characters and caps length", () => {
        expect(cleanSubject("a\u001b[31mb\u0007")).toBe("a [31mb")
        const long = cleanSubject("y".repeat(500))
        expect(long.length).toBe(MAX_SUBJECT)
        expect(long.endsWith("…")).toBe(true)
    })
})

describe("git:headline - hardening", () => {
    it("every git call disables fsmonitor, signature programs, lazy fetch and transports", async () => {
        h.hardening = []
        await readHeadline("D:/p")
        expect(h.hardening.length).toBeGreaterThan(0)
        for (const c of h.hardening) {
            expect(c.config).toEqual(expect.arrayContaining(["core.fsmonitor=false", "log.showSignature=false"]))
            expect(c.env?.GIT_NO_LAZY_FETCH).toBe("1")
            expect(c.env?.GIT_ALLOW_PROTOCOL).toBe("")
        }
    })
})
