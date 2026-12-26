// Per-project "unread" wants: agents in projects you are NOT looking at that
// started wanting you since you last visited that project. Pure - unit-tested
// in isolation (tests/projectUnread.test.ts); the store feeds it `wantKinds`.
//
// Three facts, three answers, kept apart on purpose:
//   - the WANT is `wantKinds`' alone (tileState's `wantKind`), so this cannot
//     count a session the deck's wants-you control would not;
//   - the VISIT is a timestamp the store records when a project is entered or
//     left. It changes the count and nothing else: a visit never rewrites what
//     a session IS, only whether this marker still nags about it;
//   - the ACTIVE project is excluded outright - its sessions are on the deck.

/** One want, as `wantKinds` reports it: when the session started wanting you. */
export interface UnreadWant {
    /** ms epoch; 0 when the start is unknown (e.g. restored from a last run). */
    since: number
}

/**
 * Count the unread wants per project.
 *
 * A want counts when its project is known, is not the active one, and either
 * was never visited this run or started wanting AFTER the last visit. A want
 * whose start is unknown (`since` 0) counts only for a never-visited project:
 * once you have been there, "we cannot say it is new" is not "it is new".
 *
 * Projects with nothing unread are absent rather than 0, so a caller can never
 * render a `0` it would then have to learn to hide.
 */
export function unreadByProject(
    wants: Iterable<readonly [termId: string, want: UnreadWant]>,
    projectOf: (termId: string) => string | undefined,
    activeId: string | null,
    visitedAt: Readonly<Record<string, number>>
): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [termId, want] of wants) {
        const pid = projectOf(termId)
        if (!pid || pid === activeId) continue
        const visited = visitedAt[pid]
        if (visited !== undefined && !(want.since > visited)) continue
        out[pid] = (out[pid] ?? 0) + 1
    }
    return out
}

/** The sum across projects - the topbar chip's number. */
export function unreadTotal(byProject: Readonly<Record<string, number>>): number {
    let n = 0
    for (const v of Object.values(byProject)) n += v
    return n
}

/**
 * The words a screen reader (and the tooltip) gets for an unread count, or null
 * at zero - the marker only ever adds. `scope` distinguishes the topbar's sum
 * ("in other projects") from a single project's row.
 */
export function unreadLabel(count: number, scope: "project" | "others"): string | null {
    if (!(count > 0)) return null
    const who = count === 1 ? "1 agent wants" : `${count} agents want`
    return scope === "others" ? `${who} you in other projects` : `${who} you, new since your last visit`
}
