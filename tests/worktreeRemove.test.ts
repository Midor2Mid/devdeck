import { describe, it, expect } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { removeWorktreeFolder } from "../src/main/worktreeRemove"
import { removeTree } from "../src/main/removeTree"
import { removeMergedWorktree, removeConfirmedWorktree } from "../src/main/worktreeHousekeeping"
import type { GitResult } from "../src/main/worktrees"
import { g, tempRepo } from "./helpers/realGit"

const remover = (repo: string, p: string, o: { force: boolean }) => removeWorktreeFolder(repo, p, o)

const target = (): string => {
    const t = mkdtempSync(join(tmpdir(), "dd-r5c-target-"))
    writeFileSync(join(t, "precious.txt"), "keep")
    return t
}

const worktree = (): { d: string; wt: string } => {
    const d = tempRepo()
    const wt = d + ".wt"
    g(d, "worktree", "add", "-q", "-b", "feat", wt)
    return { d, wt }
}

/**
 * The regressions for the Critical and its race: git's recursive delete
 * follows a junction and empties its target. Real git, real junctions.
 */
describe.runIf(process.platform === "win32")("removal never empties a junction's target (real git)", () => {
    it("one click removes the worktree and clears git's record; the target survives", async () => {
        const { d, wt } = worktree()
        const t = target()
        symlinkSync(t, join(wt, "node_modules"), "junction")
        expect(await removeMergedWorktree(d, wt, () => [], remover)).toEqual({ ok: true })
        expect(existsSync(wt)).toBe(false)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
        expect(g(d, "worktree", "list")).not.toMatch(/\.wt/)
    })

    it("the confirmed, forced door with a deep junction leaves the target intact", async () => {
        const { d, wt } = worktree()
        const t = target()
        let deep = wt
        for (let i = 0; i < 12; i++) {
            deep = join(deep, "d" + i)
            mkdirSync(deep)
        }
        writeFileSync(join(deep, "f.txt"), "x")
        symlinkSync(t, join(deep, "nm"), "junction")
        const r = await removeConfirmedWorktree(d, wt, () => [], async () => true, remover)
        expect(r).toEqual({ ok: true })
        expect(existsSync(wt)).toBe(false)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
    })

    it("a junction to a folder holding another junction: both survive", async () => {
        const { d, wt } = worktree()
        const t = target()
        const mid = mkdtempSync(join(tmpdir(), "dd-r5c-mid-"))
        symlinkSync(t, join(mid, "inner"), "junction")
        symlinkSync(mid, join(wt, "node_modules"), "junction")
        expect((await removeMergedWorktree(d, wt, () => [], remover)).ok).toBe(true)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
        expect(existsSync(join(mid, "inner"))).toBe(true)
    })

    it("a junction planted at the last moment before the delete is still only a link", async () => {
        const { d, wt } = worktree()
        const t = target()
        // The race the reviewer found: a link appears after any check and
        // before the delete. The delete itself is the only safe place.
        const racyRm = async (p: string): Promise<void> => {
            symlinkSync(t, join(wt, "node_modules"), "junction")
            removeTree(p)
        }
        const r = await removeMergedWorktree(d, wt, () => [], (repo, p, o) => removeWorktreeFolder(repo, p, o, undefined, racyRm))
        expect(r.ok).toBe(true)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
    })

    it("one click refuses an ignored .env, and it survives", async () => {
        const { d, wt } = worktree()
        writeFileSync(join(wt, ".env"), "SECRET=1")
        const r = await removeMergedWorktree(d, wt, () => [], remover)
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/\.env/)
        expect(existsSync(join(wt, ".env"))).toBe(true)
    })

    it("a pane and a file that appear while the dialog is up refuse the removal; the file survives", async () => {
        const { d, wt } = worktree()
        writeFileSync(join(wt, "work.txt"), "shown in dialog")
        const live: string[] = []
        const ask = async (): Promise<boolean> => {
            live.push(wt)
            writeFileSync(join(wt, "later.txt"), "not shown")
            return true
        }
        const r = await removeConfirmedWorktree(d, wt, () => live, ask, remover)
        expect(r.ok).toBe(false)
        expect(existsSync(join(wt, "later.txt"))).toBe(true)
    })

    it("a file alone appearing while the dialog is up refuses too", async () => {
        const { d, wt } = worktree()
        writeFileSync(join(wt, "work.txt"), "shown in dialog")
        const ask = async (): Promise<boolean> => {
            writeFileSync(join(wt, "later.txt"), "not shown")
            return true
        }
        const r = await removeConfirmedWorktree(d, wt, () => [], ask, remover)
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/changed while you were deciding/)
        expect(existsSync(join(wt, "later.txt"))).toBe(true)
    })
})

describe("removeWorktreeFolder", () => {
    const ok = (stdout = ""): GitResult => ({ ok: true, stdout, stderr: "" })

    it("without force, a change seen at the last moment refuses before anything is deleted", async () => {
        let deleted = false
        const r = await removeWorktreeFolder("r", "D:/w", { force: false }, async () => ok("?? new.txt\n"), async () => {
            deleted = true
        })
        expect(r.ok).toBe(false)
        expect(deleted).toBe(false)
    })
    it("a failed delete says the folder may be partly gone, and git is not asked", async () => {
        const asked: string[][] = []
        const r = await removeWorktreeFolder("r", "D:/w", { force: true }, async (_c, a) => {
            asked.push(a)
            return ok()
        }, async () => {
            throw Object.assign(new Error("busy"), { code: "EBUSY" })
        })
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/EBUSY/)
        expect(asked.some((a) => a[0] === "worktree")).toBe(false)
    })
    it("falls back to prune when git won't drop its record", async () => {
        const asked: string[] = []
        const r = await removeWorktreeFolder("r", "D:/w", { force: true }, async (_c, a) => {
            asked.push(a.join(" "))
            return a[1] === "remove" ? { ok: false, stdout: "", stderr: "no" } : ok()
        }, async () => {})
        expect(r.ok).toBe(true)
        expect(asked).toContain("worktree prune")
    })
})
