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
vi.mock("../src/main/gitBin", () => ({ gitBin: () => h.bin }))

import type { ExecFileException } from "child_process"
import { execGit, spawnGit, GIT_NOT_FOUND } from "../src/main/gitExec"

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
        await new Promise<void>((resolve) => execGit(["status"], {}, () => resolve()))
        spawnGit(["config"])
        expect(h.calls).toEqual([h.bin, h.bin])
    })
})
