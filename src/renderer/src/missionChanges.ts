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
    | { kind: "none"; rechecking: boolean }
    | { kind: "rows"; rows: ChangeRow[] }

export function changesView(
    projects: { id: string }[],
    changes: Readonly<Record<string, number | null>>,
    fresh: Readonly<Record<string, true>>
): ChangesView {
    const rows: ChangeRow[] = projects
        .filter((p) => p.id in changes && changes[p.id] !== 0)
        .map((p) => {
            const n = changes[p.id]
            return {
                id: p.id,
                text: n === null ? "couldn't check for changes" : `${n} changed file${n === 1 ? "" : "s"}`,
                rechecking: !fresh[p.id]
            }
        })
    if (rows.length) return { kind: "rows", rows }
    if (projects.some((p) => !(p.id in changes))) return { kind: "checking" }
    return { kind: "none", rechecking: projects.some((p) => !fresh[p.id]) }
}
