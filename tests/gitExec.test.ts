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
import { execGit, spawnGit, GIT_NOT_FOUND, hardenedArgs, isReadOnlyGit, untrustedFilterOverrides } from "../src/main/gitExec"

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
        expect(a.slice(-5)).toEqual(["diff", "--no-ext-diff", "--no-textconv", "--", "x"])
        for (const k of ["core.fsmonitor=false", "core.sshCommand=false", "log.showSignature=false"])
            expect(a).toContain(k)
        expect(hardenedArgs(["status", "--porcelain"])).toContain("core.fsmonitor=false")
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

describe("untrustedFilterOverrides", () => {
    const z = (...e: [string, string, string][]): string => e.map(([s, k, v]) => `${s}\0${k}\n${v}`).join("\0") + "\0"

    it("blanks every filter the repository defines", () => {
        const o = untrustedFilterOverrides(z(["local", "filter.evil.clean", "touch pwned"]))
        expect(o).toEqual([
            "-c", "filter.evil.clean=", "-c", "filter.evil.smudge=", "-c", "filter.evil.process=",
            "-c", "filter.evil.required=false"
        ])
    })

    it("keeps the user's own filters, and a local copy identical to them (git lfs install --local)", () => {
        expect(
            untrustedFilterOverrides(
                z(
                    ["global", "filter.lfs.clean", "git-lfs clean -- %f"],
                    ["local", "filter.lfs.clean", "git-lfs clean -- %f"],
                    ["system", "filter.lfs.process", "git-lfs filter-process"]
                )
            )
        ).toEqual([])
    })

    it("blanks a trusted filter the repository redefines", () => {
        const o = untrustedFilterOverrides(
            z(["global", "filter.lfs.process", "git-lfs filter-process"], ["worktree", "filter.lfs.process", "evil"])
        )
        expect(o).toContain("filter.lfs.process=")
    })

    it("ignores junk", () => {
        expect(untrustedFilterOverrides("")).toEqual([])
        expect(untrustedFilterOverrides("garbage")).toEqual([])
    })
})
