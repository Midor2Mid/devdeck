import { describe, it, expect, vi, beforeEach } from "vitest"
import { removalPrompt } from "../src/renderer/src/worktreeRemoval"

describe("removalPrompt", () => {
    it("asks nothing when the worktree is clean and unused", () => {
        expect(removalPrompt({ branch: "feat/x", files: [], panes: 0 })).toBeNull()
    })

    it("names the uncommitted files that would be lost", () => {
        const p = removalPrompt({ branch: "feat/x", files: ["a.ts", "b.ts"], panes: 0 })
        expect(p?.danger).toBe(true)
        expect(p?.message).toContain("2 uncommitted files")
        expect(p?.message).toContain("• a.ts")
        expect(p?.message).toContain('"feat/x" is kept')
    })

    it("caps the list and counts the rest", () => {
        const files = Array.from({ length: 8 }, (_, i) => `f${i}.ts`)
        const p = removalPrompt({ branch: "b", files, panes: 0 })!
        expect(p.message).toContain("• f4.ts")
        expect(p.message).not.toContain("• f5.ts")
        expect(p.message).toContain("…and 3 more")
    })

    it("treats an unreadable status as a risk, not as clean", () => {
        const p = removalPrompt({ branch: "b", files: null, panes: 0 })
        expect(p).not.toBeNull()
        expect(p!.message).toContain("couldn't read")
    })

    it("asks when a terminal is still working in the folder", () => {
        const p = removalPrompt({ branch: "b", files: [], panes: 1 })
        expect(p!.message).toContain("1 open terminal is working")
    })
})

// The process boundary: what removeWorktree actually asks git to do.
const calls: string[][] = []
vi.mock("child_process", () => ({
    execFile: (_cmd: string, args: string[], _opts: unknown, cb: Function) => {
        calls.push(args)
        cb(null, "", "")
    }
}))

describe("removeWorktree only forces when told to", () => {
    beforeEach(() => {
        calls.length = 0
    })

    it("does not pass --force by default, so git refuses a dirty worktree", async () => {
        const { removeWorktree } = await import("../src/main/worktrees")
        await removeWorktree("D:/repo", "D:/repo.worktrees/x")
        expect(calls[0]).toEqual(["worktree", "remove", "D:/repo.worktrees/x"])
    })

    it("passes --force after the user has confirmed", async () => {
        const { removeWorktree } = await import("../src/main/worktrees")
        await removeWorktree("D:/repo", "D:/repo.worktrees/x", undefined, true)
        expect(calls[0]).toEqual(["worktree", "remove", "D:/repo.worktrees/x", "--force"])
    })
})
