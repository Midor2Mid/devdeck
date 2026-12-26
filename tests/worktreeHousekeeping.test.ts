import { describe, it, expect } from "vitest"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
    commitsAhead,
    defaultBranch,
    isSafeBranchName,
    parseStatusIgnored,
    removeConfirmedWorktree,
    removeMergedWorktree,
    sizablePaths,
    worktreeReport
} from "../src/main/worktreeHousekeeping"
import {
    blockedReason,
    confirmBlockedReason,
    formatBytes,
    lossLines,
    mergeWords,
    needsForce,
    type WorktreeInfo
} from "../src/shared/worktreeRules"
import { dirSize } from "../src/main/dirSize"
import type { GitResult } from "../src/main/worktrees"

const OK = (stdout = ""): GitResult => ({ ok: true, stdout, stderr: "" })
const FAIL: GitResult = { ok: false, stdout: "", stderr: "fatal" }

/** A scripted git: answers by joined args (and cwd for status); records every call. */
function fakeGit(answers: Record<string, GitResult>) {
    const calls: { cwd: string; args: string[] }[] = []
    const run = async (cwd: string, args: string[]): Promise<GitResult> => {
        calls.push({ cwd, args })
        const key = args[0] === "status" ? `${cwd}|status` : args.join(" ")
        // No submodules unless a test says so: ls-files answers empty.
        return answers[key] ?? (key === "ls-files -s -z" ? OK("") : FAIL)
    }
    return { run, calls }
}

const PORCELAIN = [
    "worktree D:/code/app",
    "HEAD 1111111111",
    "branch refs/heads/main",
    "",
    "worktree D:/code/app.worktrees/done",
    "HEAD 2222222222",
    "branch refs/heads/done",
    "",
    "worktree D:/code/app.worktrees/wip",
    "HEAD 3333333333",
    "branch refs/heads/wip",
    "",
    "worktree D:/code/app.worktrees/envy",
    "HEAD 4444444444",
    "branch refs/heads/envy",
    "",
    "worktree D:/elsewhere/gone",
    "HEAD 5555555555",
    "branch refs/heads/gone",
    "prunable gitdir file points to non-existent location",
    "",
    "worktree //host/share/wt",
    "HEAD 6666666666",
    "branch refs/heads/unc",
    ""
].join("\n")

const BASE: Record<string, GitResult> = {
    "worktree list --porcelain": OK(PORCELAIN),
    "symbolic-ref --quiet --short refs/remotes/origin/HEAD": FAIL,
    "rev-parse --verify --quiet --end-of-options refs/heads/main": OK("1111"),
    "rev-parse --verify --quiet --end-of-options main^{commit}": OK("1111"),
    "rev-list --count --end-of-options main..refs/heads/done": OK("0\n"),
    "rev-list --count --end-of-options main..refs/heads/wip": OK("3\n"),
    "rev-list --count --end-of-options main..refs/heads/envy": OK("0\n"),
    "D:/code/app.worktrees/done|status": OK("!! node_modules/\0"),
    "D:/code/app.worktrees/wip|status": OK(" M a.ts\0?? b.ts\0"),
    "D:/code/app.worktrees/envy|status": OK("!! .env\0!! out/\0")
}
const within = (t: string, r: string): boolean => t.toLowerCase().startsWith(r.toLowerCase())
// done's node_modules is a junction; nothing else is a link.
const isLink = (p: string): boolean => p.replace(/\\/g, "/").endsWith("done/node_modules")

describe("defaultBranch", () => {
    it("prefers a valid origin/HEAD", async () => {
        const g = fakeGit({
            "symbolic-ref --quiet --short refs/remotes/origin/HEAD": OK("origin/trunk\n"),
            "check-ref-format --branch trunk": OK("trunk\n")
        })
        expect(await defaultBranch("r", g.run)).toBe("trunk")
    })
    it("refuses an origin/HEAD that would be an option, and never asks git about it", async () => {
        const g = fakeGit({
            "symbolic-ref --quiet --short refs/remotes/origin/HEAD": OK("origin/--output=C:/x\n"),
            "rev-parse --verify --quiet --end-of-options refs/heads/main": OK()
        })
        expect(await defaultBranch("r", g.run)).toBe("main")
        expect(g.calls.some((c) => c.args.includes("--output=C:/x"))).toBe(false)
    })
    it("falls back to master, else null rather than a guess", async () => {
        expect(await defaultBranch("r", fakeGit({ "rev-parse --verify --quiet --end-of-options refs/heads/master": OK() }).run)).toBe("master")
        expect(await defaultBranch("r", fakeGit({}).run)).toBeNull()
    })
    it("isSafeBranchName rejects leading dashes and whitespace before git", async () => {
        const g = fakeGit({})
        expect(await isSafeBranchName("r", "-x", g.run)).toBe(false)
        expect(await isSafeBranchName("r", "a b", g.run)).toBe(false)
        expect(g.calls).toEqual([])
    })
})

describe("commitsAhead", () => {
    it("takes the smaller of local and origin", async () => {
        const g = fakeGit({
            "rev-parse --verify --quiet --end-of-options main^{commit}": OK(),
            "rev-parse --verify --quiet --end-of-options origin/main^{commit}": OK(),
            "rev-list --count --end-of-options main..refs/heads/x": OK("2"),
            "rev-list --count --end-of-options origin/main..refs/heads/x": OK("0")
        })
        expect(await commitsAhead("r", "refs/heads/x", "main", g.run)).toBe(0)
    })
    it("puts every revision after --end-of-options", async () => {
        const g = fakeGit({})
        await commitsAhead("r", "refs/heads/x", "main", g.run)
        for (const c of g.calls) expect(c.args).toContain("--end-of-options")
    })
    it("is null when no base ref answers", async () => {
        expect(await commitsAhead("r", "refs/heads/x", "main", fakeGit({}).run)).toBeNull()
    })
})

describe("parseStatusIgnored", () => {
    it("splits tracked, untracked and ignored, and consumes rename sources in either column", () => {
        const out = " M a\0?? b\0!! node_modules/\0R  new\0old\0 R n2\0o2\0A  c\0"
        expect(parseStatusIgnored(out)).toEqual({ dirty: 4, untracked: ["b"], ignored: ["node_modules/"] })
    })
})

describe("worktreeReport", () => {
    it("reports the facts per worktree, links left out of what would be lost", async () => {
        const r = await worktreeReport("D:/code/app", ["D:/code/app.worktrees/wip/src"], fakeGit(BASE).run, within, isLink)
        expect(r.ok).toBe(true)
        expect(r.defaultBranch).toBe("main")
        const by = Object.fromEntries(r.list.map((w) => [w.branch, w]))
        expect(by.main.main).toBe(true)
        expect(by.done).toMatchObject({ dirty: 0, untracked: [], ignored: [], ahead: 0, running: 0 })
        expect(by.wip).toMatchObject({ dirty: 1, untracked: ["b.ts"], ahead: 3, running: 1 })
        expect(by.envy).toMatchObject({ ignored: [".env", "out/"] })
    })
    it("never runs git in a prunable or network-share folder", async () => {
        const g = fakeGit(BASE)
        const r = await worktreeReport("D:/code/app", [], g.run, within, isLink)
        const by = Object.fromEntries(r.list.map((w) => [w.branch, w]))
        expect(by.gone.unreachable).toBe(true)
        expect(by.unc.unreachable).toBe(true)
        expect(g.calls.some((c) => c.cwd === "D:/elsewhere/gone" || c.cwd.startsWith("//"))).toBe(false)
    })
    it("says it could not read rather than returning an empty list", async () => {
        expect(await worktreeReport("x", [], fakeGit({}).run, within)).toEqual({ ok: false, defaultBranch: null, list: [] })
    })
})

describe("sizablePaths", () => {
    it("is git's own non-main, reachable worktrees only", async () => {
        const { parseWorktreeList } = await import("../src/main/worktrees")
        expect(sizablePaths(parseWorktreeList(PORCELAIN))).toEqual([
            "D:/code/app.worktrees/done",
            "D:/code/app.worktrees/wip",
            "D:/code/app.worktrees/envy"
        ])
    })
})

const info = (over: Partial<WorktreeInfo> = {}): WorktreeInfo => ({
    path: "D:/w",
    branch: "feat",
    head: "abc",
    main: false,
    unreachable: false,
    dirty: 0,
    untracked: [],
    ignored: [],
    ahead: 0,
    running: 0,
    ...over
})

describe("blockedReason (one click)", () => {
    it("allows a tree where nothing would be lost", () => {
        expect(blockedReason(info(), "main")).toBeNull()
    })
    it("parses git's locked line with and without a reason", async () => {
        const { parseWorktreeList } = await import("../src/main/worktrees")
        const list = parseWorktreeList("worktree D:/a\nHEAD 1\nbranch refs/heads/main\n\nworktree D:/b\nHEAD 2\nbranch refs/heads/b\nlocked on purpose\n\nworktree D:/c\nHEAD 3\nbranch refs/heads/c\nlocked\n")
        expect(list.map((w) => w.locked)).toEqual([undefined, "on purpose", ""])
    })
    it("refuses a locked tree in both doors", () => {
        expect(blockedReason(info({ locked: "" }), "main")).toBe("Locked in git. Unlock it with git worktree unlock to remove it.")
        expect(confirmBlockedReason(info({ locked: "usb drive" }))).toBe("Locked in git: usb drive. Unlock it with git worktree unlock to remove it.")
    })
    it("never allows the main tree, an unreachable one, or one with a terminal", () => {
        expect(blockedReason(info({ main: true }), "main")).toMatch(/own folder/)
        expect(blockedReason(info({ unreachable: true }), "main")).toMatch(/missing or on another computer/)
        expect(blockedReason(info({ running: 2, dirty: 4 }), "main")).toBe("2 terminals are open in it. Close them first.")
    })
    it("lists untracked and ignored files it would delete", () => {
        expect(blockedReason(info({ ignored: [".env", "local.db", "out/", "a", "b"] }), "main")).toBe(
            "Would also delete .env, local.db, out/, +2."
        )
        expect(blockedReason(info({ untracked: ["x.ts"] }), "main")).toBe("Would also delete x.ts.")
    })
    it("explains tracked changes and commits ahead", () => {
        expect(blockedReason(info({ dirty: 1 }), "main")).toBe("1 uncommitted change.")
        expect(blockedReason(info({ ahead: 3 }), "main")).toBe("3 commits ahead of main.")
    })
    it("refuses every unknown", () => {
        expect(blockedReason(info({ dirty: null }), "main")).toMatch(/Couldn't read/)
        expect(blockedReason(info({ ahead: null }), "main")).toMatch(/in main/)
        expect(blockedReason(info({ ahead: null }), null)).toMatch(/main or master/)
    })
})

describe("confirmed door rules", () => {
    it("still refuses main, unreachable, running and unknown status", () => {
        expect(confirmBlockedReason(info({ main: true }))).not.toBeNull()
        expect(confirmBlockedReason(info({ unreachable: true }))).not.toBeNull()
        expect(confirmBlockedReason(info({ running: 1 }))).not.toBeNull()
        expect(confirmBlockedReason(info({ dirty: null }))).not.toBeNull()
    })
    it("refuses a detached tree with commits of its own, which would become unreachable", () => {
        expect(confirmBlockedReason(info({ branch: "(detached)", ahead: 2 }))).toMatch(/aren't on any branch/)
        expect(confirmBlockedReason(info({ branch: "(detached)", ahead: 0 }))).toBeNull()
    })
    it("forces only for tracked or untracked changes", () => {
        expect(needsForce(info({ ignored: [".env"] }))).toBe(false)
        expect(needsForce(info({ untracked: ["a"] }))).toBe(true)
        expect(needsForce(info({ dirty: 1 }))).toBe(true)
    })
    it("names every loss and what is kept", () => {
        const lines = lossLines(info({ dirty: 2, untracked: ["a.ts"], ignored: [".env"], ahead: 1 }), "main").join("\n")
        expect(lines).toMatch(/2 uncommitted changes/)
        expect(lines).toMatch(/Untracked, will be deleted: a\.ts/)
        expect(lines).toMatch(/Ignored by git, will be deleted: \.env/)
        expect(lines).toMatch(/1 commit ahead of main stay on the branch "feat"/)
        expect(lines).toMatch(/not touched/)
    })
})

describe("removeMergedWorktree (one click)", () => {
    it("removes when nothing would be lost, using git's spelling, never forcing", async () => {
        const calls: [string, boolean][] = []
        const remove = async (_r: string, p: string, o: { force: boolean }) => {
            calls.push([p, o.force])
            return { ok: true }
        }
        const r = await removeMergedWorktree("D:/code/app", "D:\\code\\app.worktrees\\done", () => [], remove, { git: fakeGit(BASE).run, within, isLink })
        expect(r.ok).toBe(true)
        expect(calls).toEqual([["D:/code/app.worktrees/done", false]])
    })
    it("refuses dirty, ignored files, running, main, unreachable and foreign paths without calling remove", async () => {
        const calls: string[] = []
        const remove = async (_r: string, p: string) => {
            calls.push(p)
            return { ok: true }
        }
        const d = { git: fakeGit(BASE).run, within, isLink }
        const go = (p: unknown, live: string[] = []) => removeMergedWorktree("D:/code/app", p, () => live, remove, d)
        expect((await go("D:/code/app.worktrees/wip")).error).toMatch(/uncommitted/)
        expect((await go("D:/code/app.worktrees/envy")).error).toMatch(/\.env/)
        expect((await go("D:/code/app.worktrees/done", ["D:/code/app.worktrees/done"])).error).toMatch(/terminal is open/)
        expect((await go("D:/code/app")).error).toMatch(/own folder/)
        expect((await go("D:/elsewhere/gone")).error).toMatch(/missing/)
        expect((await go("C:/Windows")).error).toMatch(/isn't one of/)
        expect((await go(42)).ok).toBe(false)
        expect(calls).toEqual([])
    })
})

describe("removeConfirmedWorktree", () => {
    const setup = () => {
        const calls: [string, boolean][] = []
        const remove = async (_r: string, p: string, o: { force: boolean }) => {
            calls.push([p, o.force])
            return { ok: true }
        }
        return { calls, remove, d: { git: fakeGit(BASE).run, within, isLink } }
    }

    it("cancel removes nothing", async () => {
        const { calls, remove, d } = setup()
        const r = await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/wip", () => [], async () => false, remove, d)
        expect(r).toEqual({ ok: false, cancelled: true })
        expect(calls).toEqual([])
    })
    it("on yes, forces only because the tree is dirty, and the dialog named the losses", async () => {
        const { calls, remove, d } = setup()
        let asked: string[] = []
        const r = await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/wip", () => [], async (q) => {
            asked = q.lines
            return true
        }, remove, d)
        expect(r.ok).toBe(true)
        expect(calls).toEqual([["D:/code/app.worktrees/wip", true]])
        expect(asked.join(" ")).toMatch(/b\.ts/)
    })
    it("does not force for ignored files alone", async () => {
        const { calls, remove, d } = setup()
        await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/envy", () => [], async () => true, remove, d)
        expect(calls).toEqual([["D:/code/app.worktrees/envy", false]])
    })
    it("a pane opened while the dialog was up refuses the removal (re-read after yes)", async () => {
        const { calls, remove, d } = setup()
        const live: string[] = []
        const r = await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/wip", () => live, async () => {
            live.push("D:/code/app.worktrees/wip")
            return true
        }, remove, d)
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/terminal is open/)
        expect(calls).toEqual([])
    })
    it("files that appeared while the dialog was up refuse the removal", async () => {
        const answers = { ...BASE }
        const git = fakeGit(answers).run
        const calls: string[] = []
        const r = await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/wip", () => [], async () => {
            answers["D:/code/app.worktrees/wip|status"] = OK(" M a.ts\0?? b.ts\0?? later.txt\0")
            return true
        }, async (_r, p) => {
            calls.push(p)
            return { ok: true }
        }, { git, within, isLink })
        expect(r.ok).toBe(false)
        expect(r.error).toMatch(/changed while you were deciding/)
        expect(calls).toEqual([])
    })
    it("refuses running and main even if the user would say yes - and never asks", async () => {
        const { calls, remove, d } = setup()
        let askedAtAll = false
        const yes = async () => {
            askedAtAll = true
            return true
        }
        expect((await removeConfirmedWorktree("D:/code/app", "D:/code/app.worktrees/wip", () => ["D:/code/app.worktrees/wip"], yes, remove, d)).ok).toBe(false)
        expect((await removeConfirmedWorktree("D:/code/app", "D:/code/app", () => [], yes, remove, d)).ok).toBe(false)
        expect(askedAtAll).toBe(false)
        expect(calls).toEqual([])
    })
})

describe("dirSize", () => {
    it("sums files and does not follow links", () => {
        const root = mkdtempSync(join(tmpdir(), "dd-size-"))
        const outside = mkdtempSync(join(tmpdir(), "dd-size-out-"))
        try {
            mkdirSync(join(root, "sub"))
            writeFileSync(join(root, "a.txt"), "12345")
            writeFileSync(join(root, "sub", "b.txt"), "123")
            writeFileSync(join(outside, "big.bin"), Buffer.alloc(10_000))
            symlinkSync(outside, join(root, "sub", "linked"), "junction")
            expect(dirSize(root)).toEqual({ bytes: 8, files: 2, partial: false })
        } finally {
            rmSync(root, { recursive: true, force: true })
            rmSync(outside, { recursive: true, force: true })
        }
    })
    it("marks a capped or unreadable walk as partial", () => {
        const root = mkdtempSync(join(tmpdir(), "dd-size-"))
        try {
            for (let i = 0; i < 5; i++) writeFileSync(join(root, `f${i}`), "x")
            expect(dirSize(root, 3).partial).toBe(true)
            expect(dirSize(join(root, "missing")).partial).toBe(true)
        } finally {
            rmSync(root, { recursive: true, force: true })
        }
    })
})

describe("row words", () => {
    it("formats bytes", () => {
        expect(formatBytes(1)).toBe("1 byte")
        expect(formatBytes(1536)).toBe("1.5 KB")
        expect(formatBytes(412 * 1024 * 1024)).toBe("412 MB")
    })
    it("says how far ahead, never 'merged'", () => {
        expect(mergeWords(0, "main")).toBe("nothing ahead of main")
        expect(mergeWords(2, "main")).toBe("2 commits ahead of main")
        expect(mergeWords(null, "main")).toBe("couldn't compare with main")
    })
})
