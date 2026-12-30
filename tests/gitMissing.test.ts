import { describe, it, expect, vi } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// UX pass 7, item 3: with git absent from PATH every folder read as "not a git
// repository" with 0 changes, and Mission said "No uncommitted changes across
// your projects". execFile reports a missing binary as ENOENT; that is a fact
// about this machine, not about the folder, and must say so.
vi.mock("electron", () => ({ app: { getPath: () => tmpdir() }, dialog: {}, BrowserWindow: class {} }))
vi.mock("child_process", () => ({
    execFile: (_cmd: string, _args: string[], _opts: unknown, cb: (e: Error | null, out: string, err: string) => void): void => {
        cb(Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" }), "", "")
    },
    spawn: (): unknown => ({ on: () => undefined })
}))

const { gitStatus } = await import("../src/main/git")
const { readHeadline } = await import("../src/main/gitHeadline")
const { deckGitNote } = await import("../src/renderer/src/deckGit")
const { gitRowView } = await import("../src/renderer/src/missionGitRow")
const { changesView } = await import("../src/renderer/src/missionChanges")

describe("git not found", () => {
    const real = mkdtempSync(join(tmpdir(), "nogit-"))

    it("gitStatus reports an unknown count and gitMissing, not a clean non-repo", async () => {
        const g = await gitStatus(real)
        expect(g.changes).toBeNull()
        expect(g.gitMissing).toBe(true)
    })

    it("the deck says git not found, not 'not a git repository'", async () => {
        expect(deckGitNote(await gitStatus(real), false, true)).toBe("git not found")
    })

    it("Mission's git line says git not found", async () => {
        const r = await readHeadline(real)
        expect(r).toEqual({ kind: "no-git" })
        expect(gitRowView(r, Date.now()).note).toBe("git not found")
    })

    it("Mission's changes section never claims 'none' without git", () => {
        expect(changesView([{ id: "a" }], { a: null }, { a: true }, { gitMissing: true })).toEqual({ kind: "no-git" })
    })
})

describe("changes section vs a session's own changed files", () => {
    it("a 0 older than a session's changed files is not an answer yet", () => {
        const projects = [{ id: "a" }, { id: "b" }]
        const fresh = { a: true, b: true } as const
        expect(changesView(projects, { a: 0, b: 0 }, fresh, { inFlight: new Set(["a"]) })).toEqual({ kind: "checking" })
        expect(changesView(projects, { a: 0, b: 0 }, fresh, { inFlight: new Set() })).toEqual({
            kind: "none",
            rechecking: false
        })
    })
})
