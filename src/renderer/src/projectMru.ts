// Most-recently-used project ordering. Pure — unit-tested in isolation.

/** Move `id` to the front of the MRU list (no duplicates). */
export function recordMru(mru: string[], id: string): string[] {
    return [id, ...mru.filter((x) => x !== id)]
}

/** Sort `ids` by MRU rank; ids not in the MRU go last, keeping their input order. */
export function orderByMru(ids: string[], mru: string[]): string[] {
    const rank = new Map(mru.map((id, i) => [id, i] as const))
    return [...ids].sort(
        (a, b) =>
            (rank.has(a) ? (rank.get(a) as number) : Infinity) -
            (rank.has(b) ? (rank.get(b) as number) : Infinity)
    )
}

/** The most recently used project that isn't `currentId`, or null. */
export function previousProjectId(mru: string[], currentId: string | null): string | null {
    const rest = mru.filter((x) => x !== currentId)
    return rest[0] ?? null
}

/**
 * Whether a project is pinned. The ONE predicate: the sort, the menu's
 * Pin/Unpin and the palette glyph all read it, so a hand-edited
 * `"pinnedAt": null` cannot show a pin on a row that sorts as unpinned.
 */
export function isPinned(p: { pinnedAt?: number | null }): boolean {
    return typeof p.pinnedAt === "number"
}

/**
 * The project list order: pinned projects first, in the order they were pinned
 * (a fixed order - it does not move under your hand), then everything else by
 * MRU. Pins replaced project groups as the way to organise the list.
 */
export function orderProjects<P extends { id: string; pinnedAt?: number }>(
    projects: P[],
    mru: string[]
): P[] {
    const pinned = projects.filter(isPinned).sort((a, b) => (a.pinnedAt as number) - (b.pinnedAt as number))
    const byId = new Map(projects.map((p) => [p.id, p] as const))
    const rest = orderByMru(
        projects.filter((p) => !isPinned(p)).map((p) => p.id),
        mru
    ).map((id) => byId.get(id) as P)
    return [...pinned, ...rest]
}
