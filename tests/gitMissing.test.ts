import { describe, it, expect, vi, beforeEach } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// UX pass 7, item 3: with git absent from PATH every folder read as "not a git
// repository" with 0 changes, and Mission said "No uncommitted changes across
// your projects". execFile reports a missing binary as ENOENT; that is a fact
// about this machine, not about the folder, and must say so.
//
// 0.27.2 review B1: ENOENT alone is NOT "git missing" - execFile raises it for
// a cwd that does not exist too, and one moved project folder made the deck and
// Mission say "git not found". `bin` drives gitBin(): null is git truly absent
// from PATH; a path makes the (mocked) spawn fail ENOENT, as a missing cwd does.
const state = vi.hoisted(() => ({ bin: null as string | null }))
vi.mock("electron", () => ({ app: { getPath: () => tmpdir() }, dialog: {}, BrowserWindow: class {} }))
vi.mock("../src/main/gitBin", async (orig) => ({
    ...(await orig<typeof import("../src/main/gitBin")>()),
    gitBin: () => state.bin
}))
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
const { changesView, gitMissingAcross } = await import("../src/renderer/src/missionChanges")

describe("git not found", () => {
    const real = mkdtempSync(join(tmpdir(), "nogit-"))
    beforeEach(() => {
        state.bin = null
    })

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

describe("a missing folder is not missing git", () => {
    const gone = join(tmpdir(), "devdeck-gone-" + Date.now())
    beforeEach(() => {
        state.bin = "C:\\git\\git.exe"
    })

    it("gitStatus: unknown count, no gitMissing, and the deck says folder not found", async () => {
        const g = await gitStatus(gone)
        expect(g.changes).toBeNull()
        expect(g.gitMissing).toBeFalsy()
        expect(deckGitNote(g, false, true)).toBe("folder not found")
    })

    it("Mission's git line says folder not found", async () => {
        const r = await readHeadline(gone)
        expect(r).toEqual({ kind: "no-folder" })
        expect(gitRowView(r, Date.now()).note).toBe("folder not found")
    })

    it("a spawn ENOENT in a folder that IS there is git gone since the PATH lookup", async () => {
        const real = mkdtempSync(join(tmpdir(), "gitgone-"))
        expect((await gitStatus(real)).gitMissing).toBe(true)
        expect(await readHeadline(real)).toEqual({ kind: "no-git" })
    })
})

describe("gitMissingAcross", () => {
    const ps = [{ id: "a" }, { id: "b" }, { id: "c" }]
    it("is not last-writer-wins: one project that ran git proves git is there", () => {
        expect(gitMissingAcross(ps, { a: true, b: false })).toBe(false)
        expect(gitMissingAcross(ps, { a: false, b: true })).toBe(false)
    })
    it("says missing when every project that answered says so", () => {
        expect(gitMissingAcross(ps, { a: true, b: true })).toBe(true)
        expect(gitMissingAcross(ps, { a: true, b: true, c: true })).toBe(true)
    })
    it("says nothing before any answer, and ignores answers for removed projects", () => {
        expect(gitMissingAcross(ps, {})).toBe(false)
        expect(gitMissingAcross(ps, { gone: true })).toBe(false)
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

    it("a 0 re-read after the session's report is an answer (ignored path, nested repo)", () => {
        const projects = [{ id: "a" }]
        const inFlight = new Set(["a"])
        // Before the re-read: still checking. After it: git looked and found
        // nothing, so the section says so instead of "Checking…" forever.
        expect(changesView(projects, { a: 0 }, { a: true }, { inFlight })).toEqual({ kind: "checking" })
        expect(changesView(projects, { a: 0 }, { a: true }, { inFlight, reread: new Set(["a"]) })).toEqual({
            kind: "none",
            rechecking: false
        })
    })
})
