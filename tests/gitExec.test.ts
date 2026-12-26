import { describe, it, expect, vi, beforeEach } from "vitest"

/*
 * gitExec's contract when git is not on PATH: refuse, never spawn. A no-op
 * mock would pass either way, so child_process records every call and the
 * tests assert there were none.
 */
const h = vi.hoisted(() => ({ calls: [] as string[], bin: null as string | null }))

vi.mock("child_process", () => ({
    execFile: (file: string, _a: string[], _o: unknown, cb: (e: null, o: string, s: string) => void) => {
        h.calls.push(file)
        cb(null, "ok", "")
    },
    spawn: (file: string) => {
        h.calls.push(file)
        return {}
    }
}))
vi.mock("../src/main/gitBin", async (orig) => ({
    ...((await orig()) as object),
    gitBin: () => h.bin
}))

import type { ExecFileException } from "child_process"
import { execGit, spawnGit, GIT_NOT_FOUND, hardenedArgs, isReadOnlyGit, filterScan, filterEnv } from "../src/main/gitExec"

describe("gitExec", () => {
    beforeEach(() => {
        h.calls = []
        h.bin = null
    })

    it("execGit fails closed with ENOENT and spawns nothing when git is missing", async () => {
        const r = await new Promise<{ err: ExecFileException | null; stderr: string }>((resolve) =>
            execGit(["status"], { cwd: "C:\\proj" }, (err, _o, stderr) => resolve({ err, stderr }))
        )
        expect(r.err?.code).toBe("ENOENT")
        expect(r.err?.message).toBe(GIT_NOT_FOUND)
        expect(h.calls).toEqual([])
    })

    it("spawnGit throws and spawns nothing when git is missing", () => {
        expect(() => spawnGit(["credential", "approve"])).toThrow(GIT_NOT_FOUND)
        expect(h.calls).toEqual([])
    })

    it("spawns the absolute path gitBin found, never the bare name", async () => {
        h.bin = "C:\\Program Files\\Git\\cmd\\git.exe"
        await new Promise<void>((resolve) => execGit(["rev-parse"], {}, () => resolve()))
        spawnGit(["config"])
        expect(h.calls).toEqual([h.bin, h.bin])
    })
})

describe("hardenedArgs", () => {
    it("reads get the full read-only config; diff never runs external diff or textconv", () => {
        const a = hardenedArgs(["diff", "--", "x"])
        expect(a.slice(-7)).toEqual([
            "diff", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "--submodule=short", "--", "x"
        ])
        expect(a).toContain("diff.submodule=short")
        for (const k of ["core.fsmonitor=false", "core.sshCommand=false", "log.showSignature=false"])
            expect(a).toContain(k)
        expect(hardenedArgs(["status", "--porcelain"]).slice(-3)).toEqual(["status", "--ignore-submodules=dirty", "--porcelain"])
    })

    it("user-triggered network ops keep the user's ssh/credentials but never run fsmonitor", () => {
        for (const args of [["pull", "--ff-only"], ["push", "-u", "origin", "b"], ["credential", "approve"]]) {
            const a = hardenedArgs(args)
            expect(a).toEqual(["-c", "core.fsmonitor=false", ...args])
        }
    })

    it("classifies reads by subcommand, not by prefix", () => {
        expect(isReadOnlyGit(["remote"])).toBe(true)
        expect(isReadOnlyGit(["remote", "get-url", "origin"])).toBe(true)
        expect(isReadOnlyGit(["remote", "add", "x", "y"])).toBe(false)
        expect(isReadOnlyGit(["config", "--local", "--get", "k"])).toBe(true)
        expect(isReadOnlyGit(["config", "--local", "k", "v"])).toBe(false)
        expect(isReadOnlyGit(["worktree", "list", "--porcelain"])).toBe(true)
        expect(isReadOnlyGit(["worktree", "add", "p"])).toBe(false)
    })

    it("refuses status/diff on the spawn path, which cannot query filter drivers first", () => {
        h.calls = []
        h.bin = "C:\\git.exe"
        expect(() => spawnGit(["status"])).toThrow(/execGit/)
        expect(h.calls).toEqual([])
    })
})

describe("filterScan", () => {
    const z = (...e: [string, string, string][]): Buffer =>
        Buffer.from(e.map(([s, k, v]) => `${s}\0${k}\n${v}\0`).join(""), "utf8")
    const blanks = (n: string): string[] => ["clean", "smudge", "process", "required"].map((c) => `filter.${n}.${c}`)

    it("blanks every filter the repository defines, names taken verbatim", () => {
        expect(filterScan(z(["local", "filter.evil.clean", "touch pwned"]))).toEqual({ ok: true, keys: blanks("evil") })
        expect(filterScan(z(["local", "filter.a=b.c.clean", "x"]))).toEqual({ ok: true, keys: blanks("a=b.c") })
    })

    it("keeps the user's own filters, and a local copy identical to them (git lfs install --local)", () => {
        const r = filterScan(
            z(
                ["global", "filter.lfs.clean", "git-lfs clean -- %f"],
                ["local", "filter.lfs.clean", "git-lfs clean -- %f"],
                ["system", "filter.lfs.process", "git-lfs filter-process"]
            )
        )
        expect(r).toEqual({ ok: true, keys: [] })
    })

    it("blanks a trusted filter the repository redefines", () => {
        const r = filterScan(z(["global", "filter.lfs.process", "git-lfs"], ["worktree", "filter.lfs.process", "evil"]))
        expect(r).toEqual({ ok: true, keys: blanks("lfs") })
    })

    it("fails closed on anything it cannot represent exactly", () => {
        const bad = [
            Buffer.concat([Buffer.from("local\0filter."), Buffer.from([0xff]), Buffer.from(".clean\nx\0")]),
            Buffer.from("local\0filter.a\nb.clean\nx\0"), // a newline in the name
            Buffer.from("mystery\0filter.a.clean\nx\0"),
            Buffer.from("local\0filter.a.clean\nx"), // unterminated
            Buffer.from("local\0")
        ]
        for (const b of bad) expect(filterScan(b), JSON.stringify(b.toString("latin1"))).toEqual({ ok: false })
        expect(filterScan(Buffer.alloc(0))).toEqual({ ok: true, keys: [] })
    })
})

describe("filterEnv", () => {
    it("appends after an existing GIT_CONFIG_COUNT, blanking commands and clearing required", () => {
        const e = filterEnv(["filter.a=b.clean", "filter.a=b.required"], {
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: "user.name",
            GIT_CONFIG_VALUE_0: "me"
        })!
        expect(e.GIT_CONFIG_COUNT).toBe("3")
        expect(e.GIT_CONFIG_KEY_0).toBe("user.name")
        expect([e.GIT_CONFIG_KEY_1, e.GIT_CONFIG_VALUE_1]).toEqual(["filter.a=b.clean", ""])
        expect([e.GIT_CONFIG_KEY_2, e.GIT_CONFIG_VALUE_2]).toEqual(["filter.a=b.required", "false"])
    })
    it("refuses a malformed existing count", () => {
        expect(filterEnv(["filter.x.clean"], { GIT_CONFIG_COUNT: "two" })).toBeNull()
    })
})
