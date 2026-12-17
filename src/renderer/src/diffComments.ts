/**
 * Comments on diff lines in Changes, sent back to the agent as one message.
 *
 * Pure so the parts that decide what is typed into an agent's pty — the line
 * numbers a comment cites, the cleaning and capping of quoted file content,
 * which pane receives it — are unit-testable without a renderer. The queue
 * lives in diffCommentQueue.ts, the send in store.ts, the UI in
 * components/DiffComments.tsx.
 */
import { cleanLine, cleanText } from "../../shared/safeText"
import { sameDir } from "../../shared/paths"
import { pasteThenSubmit } from "./diffai"
import type { BoardTask } from "./board"

/** One row of a unified diff, with the file line it stands for (if any). */
export interface DiffRow {
    text: string
    kind: "add" | "del" | "ctx" | "hunk" | "meta"
    /** Line in the old file: set for ctx and del rows. */
    oldLine?: number
    /** Line in the new file: set for ctx and add rows. */
    newLine?: number
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/**
 * Classify every row of a patch and number the ones that stand for a file line.
 * Rows before the first hunk header are meta; a `\ No newline` marker is meta.
 */
export function parseDiffRows(patch: string): DiffRow[] {
    const rows: DiffRow[] = []
    let oldN = 0
    let newN = 0
    let inHunk = false
    for (const text of patch.split("\n")) {
        const h = HUNK.exec(text)
        if (h) {
            oldN = Number(h[1])
            newN = Number(h[2])
            inHunk = true
            rows.push({ text, kind: "hunk" })
            continue
        }
        // A new file section ends the hunk: its header lines start with +++ / ---
        // too, and must not be counted as an added or removed line.
        if (text.startsWith("diff ")) inHunk = false
        if (!inHunk || text.startsWith("\\")) {
            rows.push({ text, kind: "meta" })
            continue
        }
        if (text.startsWith("+")) rows.push({ text, kind: "add", newLine: newN++ })
        else if (text.startsWith("-")) rows.push({ text, kind: "del", oldLine: oldN++ })
        else rows.push({ text, kind: "ctx", oldLine: oldN++, newLine: newN++ })
    }
    // The split leaves one empty row after a trailing newline; it is not a line.
    const last = rows[rows.length - 1]
    if (last && last.text === "" && last.kind === "ctx") rows.pop()
    return rows
}

/** Can this row be commented on? Only rows that stand for a file line. */
export function isCommentable(row: DiffRow | undefined): boolean {
    return !!row && (row.kind === "add" || row.kind === "del" || row.kind === "ctx")
}

export interface DiffComment {
    id: string
    /** Repository-relative path, as git reported it. */
    path: string
    /** First and last row index in that file's diff (for highlighting). */
    fromRow: number
    toRow: number
    /** The cited location, e.g. "12" or "12-14" or "7 (removed)". */
    where: string
    /** The diff rows commented on, as shown (with their +/-/space prefix). */
    quoted: string[]
    /** The user's own words. */
    text: string
}

/**
 * The location a range of rows cites. New-file numbers when the range has any
 * (that is where the agent edits); a range of removed lines only cites the old
 * file and says so, because that line number no longer exists in the file.
 */
export function citeRows(rows: DiffRow[], from: number, to: number): string | null {
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const picked = rows.slice(lo, hi + 1).filter(isCommentable)
    if (!picked.length) return null
    const span = (ns: number[]): string => {
        const a = Math.min(...ns)
        const b = Math.max(...ns)
        return a === b ? String(a) : `${a}-${b}`
    }
    const news = picked.map((r) => r.newLine).filter((n): n is number => n !== undefined)
    if (news.length) return span(news)
    const olds = picked.map((r) => r.oldLine).filter((n): n is number => n !== undefined)
    return `${span(olds)} (removed)`
}

/** Characters per item, quoted lines per comment, and the whole message. */
export const COMMENT_CAP = { path: 300, line: 300, text: 1000, quoted: 12, total: 8000 } as const

/** Cut to `n` characters without splitting a surrogate pair. */
function cap(s: string, n: number): string {
    if (s.length <= n) return s
    const code = s.charCodeAt(n - 1)
    return s.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}

const one = (s: string, n: number): string => cap(cleanLine(String(s)), n)

/**
 * The message for the agent: one block per comment, `path:line — comment`,
 * then the quoted diff lines. Every piece is file content or the user's typing
 * and is cleaned to one line (no ESC, no CR, no C0/C1 or bidi controls) and
 * capped before it is composed, so nothing in a file can end a bracketed paste
 * or submit half a message. Ends without a trailing newline.
 */
export function composeDiffComments(comments: DiffComment[]): string {
    let text = "Review comments on your changes. Please address each one:\n"
    for (const c of comments) {
        // The note keeps the lines the user broke it into (Shift+Enter), each
        // cleaned and indented under the first, so what was shown is what is sent.
        const lines = cap(cleanText(String(c.text)), COMMENT_CAP.text)
            .split("\n")
            .map((l) => cleanLine(l))
            .filter(Boolean)
        const note = lines[0] ?? "(no comment)"
        text += `\n${one(c.path, COMMENT_CAP.path)}:${one(c.where, 40)} — ${note}\n`
        for (const l of lines.slice(1)) text += `    ${l}\n`
        const shown = c.quoted.slice(0, COMMENT_CAP.quoted)
        // cleanLine collapses whitespace, which would flatten indentation in a
        // quote; strip controls but keep the line's own leading spaces.
        for (const q of shown) text += `    > ${cap(cleanText(q).replace(/[\n\t]/g, " "), COMMENT_CAP.line)}\n`
        const more = c.quoted.length - shown.length
        if (more > 0) text += `    > … ${more} more line${more === 1 ? "" : "s"}\n`
    }
    if (text.length > COMMENT_CAP.total) text = cap(text, COMMENT_CAP.total) + "\n[truncated]"
    // Last line of defence for anything a future edit adds without cleaning.
    return cleanText(text).replace(/\n+$/, "")
}

/**
 * One line, no file content: for a pane we cannot show supports bracketed
 * paste, where every newline would submit a line on its own. Cites each
 * location and the user's words; the agent reads the lines itself.
 */
export function diffCommentsOneLine(comments: DiffComment[]): string {
    const parts = comments.map(
        (c) => `${one(c.path, COMMENT_CAP.path)}:${one(c.where, 40)} — ${one(c.text, COMMENT_CAP.text) || "(no comment)"}`
    )
    return cap(cleanLine(`Review comments on your changes, please address each: ${parts.join(" | ")}`), COMMENT_CAP.total)
}

/**
 * The bytes to type: the full message as one bracketed paste only when the
 * pane has been seen to turn bracketed paste on (`true`); `false` and
 * `undefined` (not mounted, cannot know) take the one-line form.
 */
export function diffCommentsDelivery(comments: DiffComment[], bracketedPaste: boolean | undefined): string {
    if (bracketedPaste === true) return pasteThenSubmit(composeDiffComments(comments))
    return diffCommentsOneLine(comments) + "\r"
}

/** An agent pane on the grid, as target resolution needs to see it. */
export interface PaneInfo {
    termId: string
    cwd: string
    label: string
    /**
     * Has a running process right now: spawned this run, no recorded exit, not
     * held for a resume or restart. A pane restored after a restart sits on the
     * grid with no pty behind it, and a write to it goes nowhere. Absent means
     * live (tests and callers that already filtered).
     */
    live?: boolean
}

export type CommentTarget =
    | { kind: "one"; termId: string }
    | { kind: "pick"; panes: PaneInfo[] }
    /** The pane the user picked is no longer running here. */
    | { kind: "gone" }
    /** No running agent pane here; `idle` counts the ones on the grid waiting to be resumed or restarted. */
    | { kind: "none"; idle: number }

/**
 * Which agent pane receives comments on the diff of `cwd`.
 *
 * Candidates are the RUNNING agent panes working in that directory. A pick the
 * user made stands while it is still a candidate; once it is not, the answer is
 * "gone" whatever is left — sending to the one remaining pane would be a guess
 * the user did not make. A Board card dispatched into its own worktree owns
 * that worktree outright, so its pane wins even beside others. Otherwise
 * exactly one candidate is the target and more than one is the user's choice.
 */
export function resolveCommentTarget(
    cwd: string,
    panes: PaneInfo[],
    tasks: BoardTask[],
    picked?: string
): CommentTarget {
    const inDir = panes.filter((p) => sameDir(p.cwd, cwd))
    const here = inDir.filter((p) => p.live !== false)
    if (picked) return here.some((p) => p.termId === picked) ? { kind: "one", termId: picked } : { kind: "gone" }
    if (!here.length) return { kind: "none", idle: inDir.length }
    const owners = here.filter((p) =>
        tasks.some((t) => t.termId === p.termId && !!t.worktree && sameDir(t.worktree, cwd))
    )
    if (owners.length === 1) return { kind: "one", termId: owners[0].termId }
    if (here.length === 1) return { kind: "one", termId: here[0].termId }
    return { kind: "pick", panes: here }
}

/**
 * The card to move back to Doing after comments go to `termId`: the card that
 * names this pane, if it is waiting in Review. Comments sent to it mean it is
 * being reworked. A card in any other column stays where it is.
 */
export function reworkCardId(tasks: BoardTask[], termId: string): string | null {
    return tasks.find((t) => t.termId === termId && t.column === "review")?.id ?? null
}
