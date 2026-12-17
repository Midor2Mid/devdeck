import { describe, it, expect } from "vitest"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
    commitsAhead,
    countStatus,
    defaultBranch,
    removeMergedWorktree,
    worktreeReport
} from "../src/main/worktreeHousekeeping"
import { blockedReason, formatBytes, mergeWords } from "../src/shared/worktreeRules"
import { dirSize } from "../src/main/dirSize"
import type { GitResult } from "../src/main/worktrees"

const OK = (stdout = ""): GitResult => ({ ok: true, stdout, stderr: "" })
const FAIL: GitResult = { ok: false, stdout: "", stderr: "fatal" }

/**
 * A scripted git: answers by joined args (and cwd for status), records every
 * call so a test can assert what was - and was NOT - asked of git.
 */
function fakeGit(answers: Record<string, GitResult>) {
    const calls: { cwd: string; args: string[] }[] = []
    const run = async (cwd: string, args: string[]): Promise<GitResult> => {
        calls.push({ cwd, args })
        const key = args[0] === "status" ? `${cwd}|${args.join(" ")}` : args.join(" ")
        return answers[key] ?? FAIL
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
    ""
].join("\n")

const BASE: Record<string, GitResult> = {
    "worktree list --porcelain": OK(PORCELAIN),
    "symbolic-ref --quiet --short refs/remotes/origin/HEAD": FAIL,
    "rev-parse --verify --quiet refs/heads/main": OK("1111"),
    "rev-parse --verify --quiet main^{commit}": OK("1111"),
    "rev-list --count main..refs/heads/done": OK("0\n"),
    "rev-list --count main..refs/heads/wip": OK("3\n"),
    "D:/code/app.worktrees/done|status --porcelain": OK(""),
    "D:/code/app.worktrees/wip|status --porcelain": OK(" M a.ts\n?? b.ts\n")
}
const within = (t: string, r: string): boolean => t.toLowerCase().startsWith(r.toLowerCase())

describe("defaultBranch", () => {
    it("prefers origin/HEAD", async () => {
        const g = fakeGit({ "symbolic-ref --quiet --short refs/remotes/origin/HEAD": OK("origin/trunk\n") })
        expect(await defaultBranch("r", g.run)).toBe("trunk")
    })
    it("falls back to local main, then master", async () => {
        expect(await defaultBranch("r", fakeGit({ "rev-parse --verify --quiet refs/heads/master": OK() }).run)).toBe("master")
    })
    it("is null rather than a guess", async () => {
        expect(await defaultBranch("r", fakeGit({}).run)).toBeNull()
    })
})

describe("commitsAhead", () => {
    it("takes the smaller of local and origin, so a PR merged remotely reads merged before a pull", async () => {
        const g = fakeGit({
            "rev-parse --verify --quiet main^{commit}": OK(),
            "rev-parse --verify --quiet origin/main^{commit}": OK(),
            "rev-list --count main..refs/heads/x": OK("2"),
            "rev-list --count origin/main..refs/heads/x": OK("0")
        })
        expect(await commitsAhead("r", "refs/heads/x", "main", g.run)).toBe(0)
    })
    it("is null when no base ref answers - unknown is never merged", async () => {
        expect(await commitsAhead("r", "refs/heads/x", "main", fakeGit({}).run)).toBeNull()
    })
})

describe("countStatus", () => {
    it("counts entries, not blank lines", () => {
        expect(countStatus(" M a\n?? b\n\n")).toBe(2)
        expect(countStatus("")).toBe(0)
    })
})

describe("worktreeReport", () => {
    it("reports dirty / ahead / running per worktree", async () => {
        const r = await worktreeReport("D:/code/app", ["D:/code/app.worktrees/wip/src"], fakeGit(BASE).run, within)
        expect(r.ok).toBe(true)
        expect(r.defaultBranch).toBe("main")
        const [main, done, wip] = r.list
        expect(main.main).toBe(true)
        expect(done).toMatchObject({ dirty: 0, ahead: 0, running: 0 })
        expect(wip).toMatchObject({ dirty: 2, ahead: 3, running: 1 })
    })
    it("says it could not read rather than returning an empty list", async () => {
        expect(await worktreeReport("x", [], fakeGit({}).run, within)).toEqual({ ok: false, defaultBranch: null, list: [] })
    })
})

describe("blockedReason", () => {
    const ok = { main: false, dirty: 0, ahead: 0, running: 0 }
    it("allows a merged, clean, idle worktree", () => {
        expect(blockedReason(ok, "main")).toBeNull()
    })
    it("never allows the main tree", () => {
        expect(blockedReason({ ...ok, main: true }, "main")).toMatch(/own folder/)
    })
    it("names a running pane first", () => {
        expect(blockedReason({ ...ok, running: 2, dirty: 4 }, "main")).toBe("2 terminals are open in it. Close them first.")
    })
    it("explains uncommitted and unmerged work, singular and plural", () => {
        expect(blockedReason({ ...ok, dirty: 1 }, "main")).toBe("1 uncommitted change. Commit or discard first.")
        expect(blockedReason({ ...ok, ahead: 3 }, "main")).toBe("3 commits aren't merged into main yet.")
        expect(blockedReason({ ...ok, ahead: 1 }, "main")).toBe("1 commit isn't merged into main yet.")
    })
    it("refuses every unknown", () => {
        expect(blockedReason({ ...ok, dirty: null }, "main")).toMatch(/Couldn't read/)
        expect(blockedReason({ ...ok, ahead: null }, "main")).toMatch(/merged into main/)
        expect(blockedReason({ ...ok, ahead: null }, null)).toMatch(/main or master/)
    })
})

describe("removeMergedWorktree", () => {
    const removed: string[] = []
    const remove = async (_repo: string, path: string) => {
        removed.push(path)
        return { ok: true }
    }

    it("removes a merged clean idle worktree, using git's own spelling of the path", async () => {
        removed.length = 0
        const r = await removeMergedWorktree("D:/code/app", "D:\\code\\app.worktrees\\done", [], fakeGit(BASE).run, within, remove)
        expect(r.ok).toBe(true)
        expect(removed).toEqual(["D:/code/app.worktrees/done"])
    })

    it("refuses dirty, unmerged, running, main and foreign paths without calling remove", async () => {
        removed.length = 0
        const g = fakeGit(BASE).run
        expect((await removeMergedWorktree("D:/code/app", "D:/code/app.worktrees/wip", [], g, within, remove)).error).toMatch(/uncommitted/)
        expect((await removeMergedWorktree("D:/code/app", "D:/code/app.worktrees/done", ["D:/code/app.worktrees/done"], g, within, remove)).error).toMatch(/terminal is open/)
        expect((await removeMergedWorktree("D:/code/app", "D:/code/app", [], g, within, remove)).error).toMatch(/own folder/)
        expect((await removeMergedWorktree("D:/code/app", "C:/Windows", [], g, within, remove)).error).toMatch(/isn't one of/)
        expect((await removeMergedWorktree("D:/code/app", 42, [], g, within, remove)).ok).toBe(false)
        expect(removed).toEqual([])
    })

    it("the real removal never passes --force", async () => {
        const g = fakeGit({ ...BASE, "worktree remove D:/code/app.worktrees/done": OK() })
        const r = await removeMergedWorktree("D:/code/app", "D:/code/app.worktrees/done", [], g.run, within, async (repo, p) => {
            const res = await g.run(repo, ["worktree", "remove", p])
            return { ok: res.ok }
        })
        expect(r.ok).toBe(true)
        expect(g.calls.some((c) => c.args.includes("--force"))).toBe(false)
    })
})

describe("worktrees.removeWorktree", () => {
    it("has no force path", async () => {
        const { removeWorktree } = await import("../src/main/worktrees")
        // Signature check: exactly (repo, path). A third argument would be a force flag again.
        expect(removeWorktree.length).toBe(2)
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
            // A junction on Windows needs no privilege - the same kind of link a
            // worktree's shared node_modules is.
            symlinkSync(outside, join(root, "linked"), "junction")
            expect(dirSize(root)).toEqual({ bytes: 8, files: 2, partial: false })
        } finally {
            rmSync(root, { recursive: true, force: true })
            rmSync(outside, { recursive: true, force: true })
        }
    })
    it("marks a capped walk as partial", () => {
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
        expect(formatBytes(512)).toBe("512 bytes")
        expect(formatBytes(1536)).toBe("1.5 KB")
        expect(formatBytes(412 * 1024 * 1024)).toBe("412 MB")
    })
    it("states merge state, unknown stays unknown", () => {
        expect(mergeWords(0, "main")).toBe("merged into main")
        expect(mergeWords(2, "main")).toBe("2 commits not merged")
        expect(mergeWords(null, "main")).toBe("merge state unknown")
    })
})
