import { describe, it, expect } from "vitest"
import { commitAgo, projectsDueForRead, gitRowView, quietProjects, syncWords } from "../src/renderer/src/missionGitRow"

const NOW = Date.UTC(2026, 11, 26, 12)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe("gitRowView - four inputs, four renderings", () => {
    it("not asked yet, IPC failed, git unreadable and not a repo each say so, and name no branch", () => {
        const pending = gitRowView(undefined, NOW)
        const failed = gitRowView(null, NOW)
        const unknown = gitRowView({ kind: "unknown" }, NOW)
        const plain = gitRowView({ kind: "not-repo" }, NOW)
        expect(pending.note).toBe("reading git…")
        expect(failed.note).toBe("couldn't read git")
        expect(unknown.note).toBe("couldn't read git")
        expect(plain.note).toBe("not a git repository")
        for (const v of [pending, failed, unknown, plain]) {
            expect(v.branch).toBe("")
            expect(v.sync).toBe("")
        }
    })

    it("a tracking branch shows arrows and says the counts are as of the last fetch", () => {
        const v = gitRowView(
            {
                kind: "ok",
                head: {
                    branch: "main",
                    upstream: { kind: "tracking", name: "origin/main", ahead: 2, behind: 0 },
                    last: { subject: "feat: x", at: NOW - 3 * DAY }
                }
            },
            NOW
        )
        expect(v.note).toBeUndefined()
        expect(v.branch).toBe("main")
        expect(v.sync).toBe("2 ahead")
        expect(v.syncTip).toMatch(/last fetch/)
        expect(v.syncTip).toMatch(/never fetches/)
        expect(v.subject).toBe("feat: x")
        expect(v.subjectTip).toBe("Last commit: feat: x")
        expect(v.ago).toBe("3d ago")
    })

    it("no upstream and a gone upstream are words, not zeros", () => {
        const none = gitRowView(
            { kind: "ok", head: { branch: "b", upstream: { kind: "none" }, last: { subject: "s", at: NOW } } },
            NOW
        )
        expect(none.sync).toBe("no upstream")
        const gone = gitRowView(
            {
                kind: "ok",
                head: { branch: "b", upstream: { kind: "gone", name: "origin/b" }, last: { subject: "s", at: NOW } }
            },
            NOW
        )
        expect(gone.sync).toBe("upstream gone")
    })

    it("detached and unborn have no sync claim", () => {
        const det = gitRowView(
            {
                kind: "ok",
                head: { branch: null, detachedAt: "abc1234", upstream: { kind: "n/a" }, last: { subject: "s", at: NOW } }
            },
            NOW
        )
        expect(det.branch).toBe("detached at abc1234")
        expect(det.sync).toBe("")
        const unborn = gitRowView({ kind: "ok", head: { branch: "main", upstream: { kind: "n/a" }, last: null } }, NOW)
        expect(unborn.subject).toBe("no commits yet")
        expect(unborn.ago).toBe("")
        // Not "Last commit: no commits yet": there is no last commit to name.
        expect(unborn.subjectTip).toBe("No commits yet")
        expect(unborn.sync).toBe("")
    })
})

describe("commitAgo", () => {
    it("steps through units", () => {
        expect(commitAgo(NOW, NOW - 10_000)).toBe("just now")
        expect(commitAgo(NOW, NOW - 5 * MIN)).toBe("5m ago")
        expect(commitAgo(NOW, NOW - 5 * HOUR)).toBe("5h ago")
        expect(commitAgo(NOW, NOW - 12 * DAY)).toBe("12d ago")
        expect(commitAgo(NOW, NOW - 70 * DAY)).toBe("2mo ago")
        expect(commitAgo(NOW, NOW - 800 * DAY)).toBe("2y ago")
    })

    it("a commit from a skewed future clock reads just now, not negative", () => {
        expect(commitAgo(NOW, NOW + 3 * HOUR)).toBe("just now")
    })
})

describe("quietProjects", () => {
    it("keeps projects with no running agent, in order", () => {
        const ps = [{ id: "a" }, { id: "b" }, { id: "c" }]
        expect(quietProjects(ps, new Set(["b"]))).toEqual([{ id: "a" }, { id: "c" }])
        expect(quietProjects(ps, new Set())).toEqual(ps)
    })
})

describe("projectsDueForRead", () => {
    const a = { id: "a", path: "D:/a" }
    const b = { id: "b", path: "D:/b" }

    it("reads everything once, then nothing inside the gap, even across effect re-runs", () => {
        const last = new Map<string, number>()
        expect(projectsDueForRead([a, b], last, 1000, 5000)).toEqual([a, b])
        // A re-run with a fresh array of the same projects (a rename, a regroup).
        expect(projectsDueForRead([{ ...a }, { ...b }], last, 2000, 5000)).toEqual([])
        expect(projectsDueForRead([a, b], last, 6000, 5000)).toEqual([a, b])
    })

    it("a new or re-pointed project is read at once; the others stay throttled", () => {
        const last = new Map<string, number>()
        projectsDueForRead([a], last, 1000, 5000)
        const moved = { id: "a", path: "E:/a" }
        expect(projectsDueForRead([moved, b], last, 1500, 5000)).toEqual([moved, b])
        expect(projectsDueForRead([moved, b], last, 1600, 5000)).toEqual([])
    })
})

describe("syncWords", () => {
    it("names only the non-zero counts, in words", () => {
        expect(syncWords(0, 2)).toBe("2 behind")
        expect(syncWords(3, 0)).toBe("3 ahead")
        expect(syncWords(1, 4)).toBe("1 ahead · 4 behind")
    })
    it("says in sync rather than a pair of zeros", () => {
        expect(syncWords(0, 0)).toBe("in sync")
    })
})
