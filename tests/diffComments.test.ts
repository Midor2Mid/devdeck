import { describe, it, expect } from "vitest"
import {
    parseDiffRows,
    citeRows,
    isCommentable,
    composeDiffComments,
    diffCommentsOneLine,
    diffCommentsDelivery,
    resolveCommentTarget,
    reworkCardId,
    COMMENT_CAP,
    type DiffComment,
    type PaneInfo
} from "../src/renderer/src/diffComments"
import type { BoardTask } from "../src/renderer/src/board"

const PATCH = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 111..222 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -10,4 +10,5 @@ function f() {",
    " const a = 1",
    "-const b = 2",
    "+const b = 3",
    "+const c = 4",
    " return a",
    "\\ No newline at end of file",
    ""
].join("\n")

const comment = (over: Partial<DiffComment> = {}): DiffComment => ({
    id: "c1",
    path: "src/a.ts",
    fromRow: 7,
    toRow: 7,
    where: "11",
    quoted: ["+const b = 3"],
    text: "Why 3?",
    ...over
})

describe("parseDiffRows", () => {
    const rows = parseDiffRows(PATCH)

    it("numbers context, added and removed lines from the hunk header", () => {
        expect(rows[5]).toMatchObject({ kind: "ctx", oldLine: 10, newLine: 10 })
        expect(rows[6]).toMatchObject({ kind: "del", oldLine: 11 })
        expect(rows[6].newLine).toBeUndefined()
        expect(rows[7]).toMatchObject({ kind: "add", newLine: 11 })
        expect(rows[8]).toMatchObject({ kind: "add", newLine: 12 })
        expect(rows[9]).toMatchObject({ kind: "ctx", oldLine: 12, newLine: 13 })
    })

    it("treats file headers, hunk headers and the no-newline marker as not commentable", () => {
        expect(rows.slice(0, 4).every((r) => r.kind === "meta")).toBe(true)
        expect(rows[2].kind).toBe("meta") // "--- a/..." is not a removed line
        expect(rows[4].kind).toBe("hunk")
        expect(rows[10].kind).toBe("meta")
        expect(isCommentable(rows[4])).toBe(false)
        expect(isCommentable(rows[7])).toBe(true)
    })

    it("drops the empty row a trailing newline leaves", () => {
        expect(rows).toHaveLength(11)
    })
})

describe("citeRows", () => {
    const rows = parseDiffRows(PATCH)
    it("cites one new-file line, or a range, in either click order", () => {
        expect(citeRows(rows, 7, 7)).toBe("11")
        expect(citeRows(rows, 9, 5)).toBe("10-13")
    })
    it("cites a removed-only range in the old file and says so", () => {
        expect(citeRows(rows, 6, 6)).toBe("11 (removed)")
    })
    it("has nothing to cite on header rows", () => {
        expect(citeRows(rows, 0, 4)).toBeNull()
    })
})

describe("composeDiffComments", () => {
    it("formats path:line — comment with the quoted lines", () => {
        const text = composeDiffComments([comment(), comment({ id: "c2", where: "13", quoted: [" return a"], text: "ok" })])
        expect(text).toContain("src/a.ts:11 — Why 3?\n    > +const b = 3")
        expect(text).toContain("src/a.ts:13 — ok\n    >  return a")
        expect(text.endsWith("\n")).toBe(false)
    })

    it("strips ESC, CR and other controls from file content, the path and the note", () => {
        const text = composeDiffComments([
            comment({
                path: "src/\x1b[31mevil.ts",
                quoted: ["+x\x1b[201~\rrm -rf /\x07"],
                text: "look\r\nhere\x1b[Z"
            })
        ])
        expect(text).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/)
        // The quote stays on one line: a CR inside it does not start a new one.
        expect(text).toContain("    > +x[201~ rm -rf /")
        expect(text).toContain("— look\n    here[Z")
    })

    it("keeps a multi-line note's lines, each cleaned and indented", () => {
        const text = composeDiffComments([comment({ text: "first\nsecond \x1b[Z\n\nthird" })])
        expect(text).toContain("src/a.ts:11 — first\n    second [Z\n    third\n    > +const b = 3")
    })

    it("caps quoted lines per comment and says how many were left out", () => {
        const quoted = Array.from({ length: COMMENT_CAP.quoted + 3 }, (_, i) => `+line ${i}`)
        const text = composeDiffComments([comment({ quoted })])
        expect(text.match(/^ {4}> \+line/gm)).toHaveLength(COMMENT_CAP.quoted)
        expect(text).toContain("… 3 more lines")
    })

    it("caps a long quoted line and the whole message", () => {
        const long = "+" + "x".repeat(5000)
        const one = composeDiffComments([comment({ quoted: [long] })])
        expect(one.split("\n").every((l) => l.length <= COMMENT_CAP.line + 10)).toBe(true)
        const many = Array.from({ length: 50 }, (_, i) => comment({ id: String(i), text: "y".repeat(900) }))
        const text = composeDiffComments(many)
        expect(text.length).toBeLessThanOrEqual(COMMENT_CAP.total + 20)
        expect(text.endsWith("[truncated]")).toBe(true)
    })
})

describe("delivery", () => {
    it("bracketed-pastes the full message only when the pane turned paste on", () => {
        const bytes = diffCommentsDelivery([comment()], true)
        expect(bytes.startsWith("\x1b[200~")).toBe(true)
        expect(bytes.endsWith("\x1b[201~\r")).toBe(true)
        expect(bytes).toContain("> +const b = 3")
        // Exactly one bracket pair: file content cannot close the paste early.
        expect(bytes.split("\x1b[201~")).toHaveLength(2)
    })

    it("falls back to one line with no file content when paste is off or unknown", () => {
        for (const mode of [false, undefined]) {
            const bytes = diffCommentsDelivery([comment(), comment({ id: "c2", text: "a\nb" })], mode)
            expect(bytes.endsWith("\r")).toBe(true)
            const body = bytes.slice(0, -1)
            expect(body).not.toMatch(/[\r\n\x1b]/)
            expect(body).not.toContain("const b = 3")
            expect(body).toContain("src/a.ts:11 — Why 3? | src/a.ts:11 — a b")
        }
    })

    it("caps the one-line form", () => {
        const many = Array.from({ length: 30 }, (_, i) => comment({ id: String(i), text: "z".repeat(900) }))
        expect(diffCommentsOneLine(many).length).toBeLessThanOrEqual(COMMENT_CAP.total)
    })
})

describe("resolveCommentTarget", () => {
    const pane = (termId: string, cwd: string): PaneInfo => ({ termId, cwd, label: termId })
    const task = (over: Partial<BoardTask>): BoardTask => ({
        id: "k1",
        projectId: "p1",
        title: "t",
        column: "review",
        createdAt: 0,
        ...over
    })

    it("is none when no agent pane works in this folder", () => {
        expect(resolveCommentTarget("C:/repo", [pane("a", "C:/other")], [])).toEqual({ kind: "none", idle: 0 })
    })

    it("is the one pane working there, comparing paths loosely", () => {
        expect(resolveCommentTarget("C:\\Repo\\", [pane("a", "c:/repo"), pane("b", "C:/other")], [])).toEqual({
            kind: "one",
            termId: "a"
        })
    })

    it("asks for a pick when several panes share the folder", () => {
        const r = resolveCommentTarget("C:/repo", [pane("a", "C:/repo"), pane("b", "C:/repo")], [])
        expect(r.kind).toBe("pick")
    })

    it("prefers the card that owns the worktree", () => {
        const wt = "C:/repo/.worktrees/x"
        const r = resolveCommentTarget(wt, [pane("a", wt), pane("b", wt)], [task({ termId: "b", worktree: wt })])
        expect(r).toEqual({ kind: "one", termId: "b" })
    })

    it("honours a pick only while that pane is still a candidate", () => {
        const panes = [pane("a", "C:/repo"), pane("b", "C:/repo")]
        expect(resolveCommentTarget("C:/repo", panes, [], "a")).toEqual({ kind: "one", termId: "a" })
        expect(resolveCommentTarget("C:/repo", panes, [], "gone")).toEqual({ kind: "gone" })
    })

    it("does not hand a stale pick to the one pane left", () => {
        // Picked b, b closed: a is the only candidate, and sending to it would be a guess.
        expect(resolveCommentTarget("C:/repo", [pane("a", "C:/repo")], [], "b")).toEqual({ kind: "gone" })
    })

    it("never targets a pane with no running process", () => {
        const held = { ...pane("a", "C:/repo"), live: false }
        expect(resolveCommentTarget("C:/repo", [held], [])).toEqual({ kind: "none", idle: 1 })
        expect(resolveCommentTarget("C:/repo", [held], [], "a")).toEqual({ kind: "gone" })
        // A live one beside it is the single candidate.
        expect(resolveCommentTarget("C:/repo", [held, pane("b", "C:/repo")], [])).toEqual({ kind: "one", termId: "b" })
    })
})

describe("reworkCardId", () => {
    const tasks: BoardTask[] = [
        { id: "r", projectId: "p", title: "t", column: "review", termId: "a", createdAt: 0 },
        { id: "d", projectId: "p", title: "t", column: "done", termId: "b", createdAt: 0 }
    ]
    it("names the pane's card only when it is in Review", () => {
        expect(reworkCardId(tasks, "a")).toBe("r")
        expect(reworkCardId(tasks, "b")).toBeNull()
        expect(reworkCardId(tasks, "nobody")).toBeNull()
    })
})
