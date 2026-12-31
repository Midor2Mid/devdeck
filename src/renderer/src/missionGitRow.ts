import type { GitHeadlineResult } from "../../shared/gitHeadline"

/**
 * What Mission's quiet per-project git line says. Pure, so the wording rules
 * are tested without a renderer.
 *
 * Four inputs and they render four ways: `undefined` (not asked yet), `null`
 * (the IPC itself failed), `unknown` (git ran and we could not read it) and
 * `not-repo`. Only an `ok` answer may name a branch - a failed read drawn as a
 * blank or a default branch would be a claim nobody made.
 */
export interface GitRowView {
    /** Set when there is no headline to draw: the whole line is this sentence. */
    note?: string
    /** Branch name, or "detached at abc1234". */
    branch: string
    /** "2 ahead · 1 behind", "in sync", "no upstream", "upstream gone", or "" when the question has no answer. */
    sync: string
    /** Says what `sync` was measured against, and that DevDeck did not fetch. */
    syncTip: string
    /** Last commit subject, or "no commits yet". */
    subject: string
    /** The subject's tip: "Last commit: <subject>", or "No commits yet" - never "Last commit: no commits yet". */
    subjectTip: string
    /** "3d ago", or "" when there is no commit. */
    ago: string
}

const EMPTY: Omit<GitRowView, "note"> = { branch: "", sync: "", syncTip: "", subject: "", subjectTip: "", ago: "" }

/**
 * Coarse age of a commit, for a line that is read in a glance. A commit time in
 * the future (a skewed clock on the machine that made it) reads "just now"
 * rather than a negative age.
 */
export function commitAgo(now: number, at: number): string {
    const s = Math.max(0, Math.floor((now - at) / 1000))
    if (s < 60) return "just now"
    const m = Math.floor(s / 60)
    if (m < 60) return `${m}m ago`
    const h = Math.floor(m / 60)
    if (h < 24) return `${h}h ago`
    const d = Math.floor(h / 24)
    if (d < 30) return `${d}d ago`
    if (d < 365) return `${Math.floor(d / 30)}mo ago`
    return `${Math.floor(d / 365)}y ago`
}

/**
 * Ahead / behind as words: bare `↑0 ↓2` in mono was the one figure on the row
 * a stranger could not read. Only the non-zero counts are named; both zero is
 * "in sync" (as of the last fetch - the tip says so). Pure.
 */
export function syncWords(ahead: number, behind: number): string {
    const parts: string[] = []
    if (ahead > 0) parts.push(`${ahead} ahead`)
    if (behind > 0) parts.push(`${behind} behind`)
    return parts.length ? parts.join(" · ") : "in sync"
}

export function gitRowView(r: GitHeadlineResult | null | undefined, now: number): GitRowView {
    if (r === undefined) return { ...EMPTY, note: "reading git…" }
    if (r === null || r.kind === "unknown") return { ...EMPTY, note: "couldn't read git" }
    if (r.kind === "not-repo") return { ...EMPTY, note: "not a git repository" }
    if (r.kind === "no-git") return { ...EMPTY, note: "git not found" }
    // The deck's words for the same fact (deckGitNote), so the two agree.
    if (r.kind === "no-folder") return { ...EMPTY, note: "folder not found" }
    const h = r.head
    const branch = h.branch ?? `detached at ${h.detachedAt ?? "?"}`
    let sync = ""
    let syncTip = ""
    const u = h.upstream
    if (u.kind === "tracking") {
        sync = syncWords(u.ahead, u.behind)
        syncTip =
            `${u.ahead} commit${u.ahead === 1 ? "" : "s"} ahead of and ${u.behind} behind ${u.name}, ` +
            "as of the last fetch. DevDeck never fetches, so behind can be more than this."
    } else if (u.kind === "none") {
        sync = "no upstream"
        syncTip = "This branch does not track a remote branch."
    } else if (u.kind === "gone") {
        sync = "upstream gone"
        syncTip = `This branch tracks ${u.name}, which no longer exists (as of the last fetch).`
    }
    return {
        branch,
        sync,
        syncTip,
        subject: h.last ? h.last.subject : "no commits yet",
        subjectTip: h.last ? `Last commit: ${h.last.subject}` : "No commits yet",
        ago: h.last ? commitAgo(now, h.last.at) : ""
    }
}

/**
 * The projects that get a git line: those with no agent running. "Running"
 * is the caller's fact (a live process behind the pane), passed in as ids, so
 * this cannot disagree with the tiles about which sessions are alive. Order is
 * the caller's project order.
 */
export function quietProjects<P extends { id: string }>(projects: P[], runningProjectIds: Set<string>): P[] {
    return projects.filter((p) => !runningProjectIds.has(p.id))
}

/**
 * The projects whose git line is due a re-read, stamping `lastRead` for each
 * one returned. The stamp is keyed on id AND path, so a re-pointed project is
 * read at once, while a rename or a regroup (which replaces the project list)
 * does not re-spawn git for every project. `lastRead` is owned by the caller
 * and outlives any one effect run - that is the point of passing it in.
 */
export function projectsDueForRead<P extends { id: string; path: string }>(
    projects: P[],
    lastRead: Map<string, number>,
    now: number,
    gapMs: number
): P[] {
    const due = projects.filter((p) => {
        const at = lastRead.get(p.id + "\0" + p.path)
        return at === undefined || now - at >= gapMs
    })
    for (const p of due) lastRead.set(p.id + "\0" + p.path, now)
    return due
}
