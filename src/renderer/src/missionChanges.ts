/**
 * Mission's "Uncommitted changes" section, as data.
 *
 * Mission went back to "Checking your projects for changes…" for 40 seconds
 * and more once agents started, throwing away a count it already had (ux
 * 2026-12-30 #9): the counts lived in component state, and a remount started
 * from nothing. The facts had not changed; it looked as though Mission had
 * lost track. Counts now outlive the mount (`rememberChanges`), a count not
 * yet re-read this mount is marked `rechecking`, and "Checking…" is kept for
 * the one case it is true - there has never been an answer.
 *
 * `null` is a read that failed and `undefined` (absent) is one never made;
 * they stay two states here, as everywhere.
 */

/** The last answer per project, across Mission's mounts. Module state, like the tails. */
const last: Record<string, number | null> = {}

/** Every count Mission has ever had, to start a fresh mount from. */
export function rememberedChanges(): Record<string, number | null> {
    return { ...last }
}

/** Record one project's answer for the next mount. */
export function rememberChanges(projectId: string, count: number | null): void {
    last[projectId] = count
}

export interface ChangeRow {
    id: string
    /** "2 changed files", or "couldn't check for changes". */
    text: string
    /** Shown from an earlier read; this mount has not re-read it yet. */
    rechecking: boolean
}

export type ChangesView =
    | { kind: "checking" }
    /** git could not be run, so no project's changes can be known. */
    | { kind: "no-git" }
    | { kind: "none"; rechecking: boolean }
    | { kind: "rows"; rows: ChangeRow[] }

/**
 * Is git missing, across every project Mission has asked?
 *
 * It was last-writer-wins: each answer overwrote one boolean, so whichever
 * project answered last spoke for the machine. Only a project that ANSWERED
 * counts, and every one that answered must say git is missing - a single read
 * that ran git proves git is there, whatever another project said.
 */
export function gitMissingAcross(
    projects: { id: string }[],
    missing: Readonly<Record<string, boolean>>
): boolean {
    const asked = projects.filter((p) => p.id in missing)
    return asked.length > 0 && asked.every((p) => missing[p.id])
}

/**
 * `gitMissing`: git could not be run at all. Every count is then unknown for
 * the same reason, and one sentence saying so beats a "couldn't check" row per
 * project - and it is never "No uncommitted changes".
 *
 * `inFlight`: projects one of whose sessions has changed files right now. A 0
 * for such a project is older than that evidence (the two polls run on
 * different clocks), so it is treated as not yet answered rather than letting
 * the section say "No uncommitted changes" under a tile that says CHANGED.
 *
 * `reread`: in-flight projects re-read AFTER the session's report. Their 0 is
 * an answer: git looked after the evidence and still counts nothing (the
 * session wrote to an ignored path or a nested repo). Without this the
 * section said "Checking your projects for changes…" for as long as the
 * session stayed changed.
 */
export function changesView(
    projects: { id: string }[],
    changes: Readonly<Record<string, number | null>>,
    fresh: Readonly<Record<string, true>>,
    opts: {
        gitMissing?: boolean
        inFlight?: ReadonlySet<string>
        reread?: ReadonlySet<string>
        folderMissing?: ReadonlySet<string>
    } = {}
): ChangesView {
    if (opts.gitMissing) return { kind: "no-git" }
    // A project whose folder is gone has no tree, so it is not in this
    // section at all: listing it as "couldn't check for changes" with Diff and
    // Review offered disagreed with "folder not found" two sections down, and
    // the actions assumed a tree. Its one row is in "at rest", with Locate.
    if (opts.folderMissing?.size) projects = projects.filter((p) => !opts.folderMissing!.has(p.id))
    const answered = (id: string): boolean =>
        id in changes && !(changes[id] === 0 && opts.inFlight?.has(id) && !opts.reread?.has(id))
    const rows: ChangeRow[] = projects
        .filter((p) => answered(p.id) && changes[p.id] !== 0)
        .map((p) => {
            const n = changes[p.id]
            return {
                id: p.id,
                text: n === null ? "couldn't check for changes" : `${n} changed file${n === 1 ? "" : "s"}`,
                rechecking: !fresh[p.id]
            }
        })
    if (rows.length) return { kind: "rows", rows }
    if (projects.some((p) => !answered(p.id))) return { kind: "checking" }
    return { kind: "none", rechecking: projects.some((p) => !fresh[p.id]) }
}

/**
 * Projects whose folder is known to be gone, from either reading that says
 * so: the folder probe (`missing`) or git's headline (`no-folder`). Sorted
 * ids joined by "|", so a component can memoise the Set on a string. Pure.
 */
export function goneProjectsKey(
    projects: readonly { id: string }[],
    folderStates: Readonly<Record<string, string>>,
    heads: Readonly<Record<string, { kind: string } | null | undefined>>
): string {
    return projects
        .filter((p) => folderStates[p.id] === "missing" || heads[p.id]?.kind === "no-folder")
        .map((p) => p.id)
        .sort()
        .join("|")
}
