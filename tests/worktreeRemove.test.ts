import { beforeAll, describe, it, expect } from "vitest"
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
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

/**
 * Built by git once, then copied for each test: a copy costs no git process,
 * where building one took three, and on a busy machine those went past the
 * limit. Copied, not shared: every check reads the status of ALL the repo's
 * worktrees, so in a shared repo each test also paid for the earlier ones'.
 */
let template = ""
const worktree = (...opts: string[]): { d: string; wt: string } => {
    // Inside the template's own parent, so the path keeps git's spelling (see tempRepo).
    const d = mkdtempSync(template + "-")
    cpSync(template, d, { recursive: true })
    const wt = d + ".wt"
    g(d, "worktree", "add", "-q", ...opts, "-b", "feat", wt)
    return { d, wt }
}

/** Above the 8 s the app itself gives a single git call (worktrees.ts), so git's answer decides. */
const REAL_GIT_MS = 20_000

/**
 * The regressions for the Critical and its race: git's recursive delete
 * follows a junction and empties its target. Real git, real junctions.
 */
describe.runIf(process.platform === "win32")("removal never empties a junction's target (real git)", { timeout: REAL_GIT_MS }, () => {
    beforeAll(() => {
        template = tempRepo()
        writeFileSync(join(template, "a.txt"), "a")
        g(template, "add", "a.txt")
        g(template, "commit", "-q", "-m", "a")
    }, REAL_GIT_MS)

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

    it("a worktree the user locked is not deleted by either door, and stays locked", async () => {
        const { d, wt } = worktree("--lock", "--reason", "on purpose")
        const one = await removeMergedWorktree(d, wt, () => [], remover)
        expect(one.ok).toBe(false)
        expect(one.error).toBe("Locked in git: on purpose. Unlock it with git worktree unlock to remove it.")
        let asked = false
        const two = await removeConfirmedWorktree(d, wt, () => [], async () => {
            asked = true
            return true
        }, remover)
        expect(two.ok).toBe(false)
        expect(asked).toBe(false)
        expect(existsSync(join(wt, "a.txt"))).toBe(true)
        expect(g(d, "worktree", "list", "--porcelain")).toMatch(/locked on purpose/)
    })

    it("a lock taken while the confirm dialog is open refuses after the yes", async () => {
        const { d, wt } = worktree()
        writeFileSync(join(wt, "work.txt"), "shown")
        const r = await removeConfirmedWorktree(d, wt, () => [], async () => {
            g(d, "worktree", "lock", wt)
            return true
        }, remover)
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/Locked in git\. Unlock/)
        expect(existsSync(join(wt, "work.txt"))).toBe(true)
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
    const LISTED = "worktree D:/r\nHEAD 1\nbranch refs/heads/main\n\nworktree D:/w\nHEAD 2\nbranch refs/heads/x\n"
    const UNLISTED = "worktree D:/r\nHEAD 1\nbranch refs/heads/main\n"

    it("without force, a change seen at the last moment refuses before anything is deleted", async () => {
        let deleted = false
        const r = await removeWorktreeFolder("r", "D:/w", { force: false }, async () => ok("?? new.txt\0"), async () => {
            deleted = true
        })
        expect(r.ok).toBe(false)
        expect(deleted).toBe(false)
    })
    it("without force, an ignored file that appeared at the last moment refuses too", async () => {
        let deleted = false
        const r = await removeWorktreeFolder("r", "D:/w", { force: false }, async (_c, a) => {
            expect(a).toContain("--ignored=matching")
            return ok("!! out/\0")
        }, async () => {
            deleted = true
        })
        expect(r.ok).toBe(false)
        expect(deleted).toBe(false)
    })
    it("a failed delete names the busy file case, offers a retry, and git is not asked", async () => {
        const asked: string[][] = []
        const r = await removeWorktreeFolder("r", "D:/w", { force: true }, async (_c, a) => {
            asked.push(a)
            return ok()
        }, async () => {
            throw Object.assign(new Error("busy"), { code: "EBUSY" })
        })
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/in use by another program \(EBUSY\).*remove it again/)
        expect(asked.some((a) => a[0] === "worktree")).toBe(false)
    })
    it("never retries with force twice or prunes; a failed remove is checked against the list", async () => {
        const asked: string[] = []
        const r = await removeWorktreeFolder("r", "D:/w", { force: true }, async (_c, a) => {
            const k = a.join(" ")
            asked.push(k)
            if (k === "worktree remove --force D:/w") return { ok: false, stdout: "", stderr: "locked" }
            if (k === "worktree list --porcelain") return ok(UNLISTED)
            return ok()
        }, async () => {})
        expect(r.ok).toBe(true)
        expect(asked.some((k) => k.includes("--force --force"))).toBe(false)
        expect(asked.some((k) => k.includes("prune"))).toBe(false)
    })
    it("still listed after the remove is a failure, not a silent ok", async () => {
        const r = await removeWorktreeFolder("r", "D:/w", { force: true }, async (_c, a) => {
            if (a[1] === "remove") return { ok: false, stdout: "", stderr: "no" }
            if (a[1] === "list") return ok(LISTED)
            return ok()
        }, async () => {})
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/still lists/)
    })
})
