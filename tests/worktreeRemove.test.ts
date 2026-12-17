import { describe, it, expect } from "vitest"
import { existsSync, mkdtempSync, writeFileSync, symlinkSync, lstatSync, rmdirSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { removeWorktreeFolder, unlinkAll, type LinkWalk } from "../src/main/worktreeRemove"
import { removeMergedWorktree, removeConfirmedWorktree } from "../src/main/worktreeHousekeeping"
import { findLinks } from "../src/main/dirSize"
import { g, tempRepo } from "./helpers/realGit"

// The real walk, synchronously - the app runs the same function in a worker.
const walk: LinkWalk = async (root) => findLinks(root)
const remover = (repo: string, p: string, o: { force: boolean }) => removeWorktreeFolder(repo, p, o, walk)

/**
 * The regression for the Critical: Git for Windows' recursive delete follows a
 * junction and empties its target. Real git, a real junction - a fake git
 * could never have shown this.
 */
describe.runIf(process.platform === "win32")("removal never empties a junction's target (real git)", () => {
    const fixture = () => {
        const d = tempRepo()
        const wt = d + ".wt"
        g(d, "worktree", "add", "-q", "-b", "feat", wt)
        const target = mkdtempSync(join(tmpdir(), "dd-r5c-target-"))
        writeFileSync(join(target, "precious.txt"), "keep")
        symlinkSync(target, join(wt, "node_modules"), "junction")
        return { d, wt, target }
    }

    it("one click removes the worktree and leaves the target intact", async () => {
        const { d, wt, target } = fixture()
        const r = await removeMergedWorktree(d, wt, [], remover)
        expect(r).toEqual({ ok: true })
        expect(existsSync(wt)).toBe(false)
        expect(existsSync(join(target, "precious.txt"))).toBe(true)
    })

    it("the confirmed, forced door leaves the target intact too", async () => {
        const { d, wt, target } = fixture()
        writeFileSync(join(wt, "dirty.txt"), "untracked")
        const r = await removeConfirmedWorktree(d, wt, [], async () => true, remover)
        expect(r).toEqual({ ok: true })
        expect(existsSync(wt)).toBe(false)
        expect(existsSync(join(target, "precious.txt"))).toBe(true)
    })

    it("one click refuses an ignored .env, and it survives", async () => {
        const { d, wt } = fixture()
        writeFileSync(join(wt, ".env"), "SECRET=1")
        const r = await removeMergedWorktree(d, wt, [], remover)
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/\.env/)
        expect(existsSync(join(wt, ".env"))).toBe(true)
    })
})

describe("unlinkAll refuses on any doubt", () => {
    it("an incomplete walk hands nothing to git", async () => {
        let gitCalled = false
        const r = await removeWorktreeFolder("r", "D:/w", { force: false }, async () => ({ links: [], complete: false }), async () => {
            gitCalled = true
            return { ok: true, stdout: "", stderr: "" }
        })
        expect(r.ok).toBe(false)
        expect(gitCalled).toBe(false)
    })
    it("a path that stopped being a link is not touched", async () => {
        const dir = mkdtempSync(join(tmpdir(), "dd-r5c-real-"))
        const r = await unlinkAll("x", async () => ({ links: [dir], complete: true }))
        expect(r.ok).toBe(false)
        expect(existsSync(dir)).toBe(true)
    })
    it("an unlink that fails refuses", async () => {
        const fs = {
            lstatSync: (() => ({ isSymbolicLink: () => true })) as unknown as typeof lstatSync,
            unlinkSync: (() => {
                throw new Error("EPERM")
            }) as unknown as typeof unlinkSync,
            rmdirSync: (() => {
                throw new Error("EPERM")
            }) as unknown as typeof rmdirSync
        }
        const r = await unlinkAll("x", async () => ({ links: ["D:/w/node_modules"], complete: true }), fs)
        expect(r.ok).toBe(false)
    })
})
