import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { gitBin } from "../src/main/gitBin"
import { fullDiff, fileDiff } from "../src/main/changes"
import { worktreeReport, removeMergedWorktree } from "../src/main/worktreeHousekeeping"
import { removeWorktreeFolder } from "../src/main/worktreeRemove"
import { blockedReason, lossLines } from "../src/shared/worktreeRules"
import { g, tempRepo } from "./helpers/realGit"

/*
 * Submodules vs the automatic-read hardening (audit2 security follow-up 3).
 *  1. `diff.submodule=diff` in the parent made `git diff` recurse into the
 *     submodule, where the submodule's own diff.external ran.
 *  2. `--ignore-submodules=dirty` hides uncommitted work inside a submodule,
 *     so worktree removal must treat a populated submodule as unknown work,
 *     not as clean - one click refuses, and the confirm dialog names it.
 */
const bin = gitBin()
const sub = (cwd: string, ...a: string[]): string => g(cwd, "-c", "protocol.file.allow=always", ...a)

describe.runIf(bin !== null)("submodules", { timeout: 60000 }, () => {
    const dirs: string[] = []
    let marker = ""
    const ran = (): string => (existsSync(marker) ? readFileSync(marker, "utf8").trim() : "")
    /** A repo on main with a submodule `lib` checked out. */
    const withSubmodule = (): { repo: string; lib: string } => {
        const src = tempRepo("dd-subsrc-")
        writeFileSync(join(src, "a.txt"), "one\n")
        g(src, "add", "a.txt")
        g(src, "commit", "-qm", "a")
        const repo = tempRepo("dd-subsup-")
        dirs.push(src, repo)
        sub(repo, "submodule", "add", "-q", src, "lib")
        g(repo, "commit", "-qm", "add lib")
        return { repo, lib: src }
    }
    beforeEach(() => {
        const d = tempRepo("dd-submarker-")
        dirs.push(d)
        marker = join(d, "marker").replace(/\\/g, "/")
    })
    afterEach(() => {
        for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
    })

    it("diff.submodule=diff does not reach the submodule's diff.external", async () => {
        const { repo } = withSubmodule()
        const inner = join(repo, "lib")
        g(inner, "config", "diff.external", `echo external >> '${marker}'; true`)
        writeFileSync(join(inner, "a.txt"), "two\n")
        g(inner, "commit", "-qam", "two")
        g(repo, "config", "diff.submodule", "diff")
        g(repo, "diff") // armed: plain git trips it
        expect(ran()).not.toBe("")
        rmSync(marker)
        expect(await fullDiff(repo)).toContain("lib")
        await fileDiff(repo, "lib", { staged: false, untracked: false })
        expect(ran()).toBe("")
    })

    it("a worktree whose submodule holds uncommitted work is not one-click removable", async () => {
        const { repo } = withSubmodule()
        const wt = join(repo + ".wt", "feat")
        dirs.push(repo + ".wt")
        g(repo, "worktree", "add", "-q", "-b", "feat", wt)
        sub(wt, "submodule", "update", "-q", "--init")
        writeFileSync(join(wt, "lib", "a.txt"), "precious uncommitted work\n")

        const report = await worktreeReport(repo, [])
        const row = report.list.find((w) => w.branch === "feat")!
        expect(row.dirty).toBe(0) // status cannot see it - the reason for the rule
        expect(row.submodules).toEqual(["lib"])
        expect(blockedReason(row, report.defaultBranch)).toMatch(/submodule/)
        expect(lossLines(row, report.defaultBranch).join(" ")).toMatch(/Submodules.*lib/)

        const r = await removeMergedWorktree(repo, row.path, () => [], (rp, p, o) => removeWorktreeFolder(rp, p, o))
        expect(r.ok).toBe(false)
        // The last-moment check refuses on its own too, whatever the row said.
        const direct = await removeWorktreeFolder(repo, row.path, { force: false })
        expect(direct.ok).toBe(false)
        expect(direct.error).toMatch(/submodules \(lib\)/)
        expect(readFileSync(join(wt, "lib", "a.txt"), "utf8")).toMatch(/precious/)
    })

    it("an unpopulated submodule (never initialised) is not an unknown", async () => {
        const { repo } = withSubmodule()
        const wt = join(repo + ".wt", "plain")
        dirs.push(repo + ".wt")
        g(repo, "worktree", "add", "-q", "-b", "plain", wt)
        const report = await worktreeReport(repo, [])
        const row = report.list.find((w) => w.branch === "plain")!
        expect(row.submodules).toBeUndefined()
        expect(blockedReason(row, report.defaultBranch)).toBeNull()
    })
})

/*
 * 3. GIT_CONFIG_COUNT arrived in git 2.31; older git ignores it, so the
 * filter blanking would silently fail open. Simulated: no old git is
 * installed here, so child_process answers the probe the way such a git does
 * (the sentinel is not set) and the test asserts status is never run.
 */
describe("a git that ignores GIT_CONFIG_COUNT", () => {
    afterEach(() => {
        vi.doUnmock("child_process")
        vi.resetModules()
    })
    it("refuses status/diff when the repo defines a filter, and runs nothing", async () => {
        vi.resetModules()
        const ran: string[][] = []
        vi.doMock("child_process", () => ({
            execFile: (_b: string, args: string[], _o: unknown, cb: (e: unknown, o: unknown, s: unknown) => void) => {
                ran.push(args)
                const sub = args[args.lastIndexOf("-c") + 2]
                if (sub === "config" && args.includes("--get-regexp"))
                    return cb(null, Buffer.from("local\0filter.evil.clean\ntouch pwned\0"), Buffer.alloc(0))
                if (sub === "config") return cb(Object.assign(new Error("exit 1"), { code: 1 }), "", "") // sentinel unseen
                return cb(null, "", "")
            },
            spawn: () => ({})
        }))
        vi.doMock("../src/main/gitBin", async (orig) => ({ ...((await orig()) as object), gitBin: () => "C:\\old\\git.exe" }))
        const { execGit, FILTER_REFUSED } = await import("../src/main/gitExec")
        const r = await new Promise<{ err: { code?: unknown } | null; stderr: string }>((resolve) =>
            execGit(["status", "--porcelain"], { cwd: "C:\\proj" }, (err, _o, stderr) => resolve({ err, stderr }))
        )
        expect(r.err?.code).toBe("EFILTER")
        expect(r.stderr).toBe(FILTER_REFUSED)
        expect(ran.some((a) => a.includes("status"))).toBe(false)
    })
})
