// The MRU overlay's pure half: when it may appear, and what each row says.
// Unit-tested in tests/mruOverlay.test.ts; MruOverlay.tsx only paints it.

/**
 * How long Ctrl+Shift+K must be held before the overlay paints. A quick tap
 * commits on release well inside this, so the one-tap flip to the previous
 * project never flashes a list nobody asked to read.
 */
export const MRU_OVERLAY_DELAY_MS = 150

/**
 * The folder that CONTAINS a project, which is what tells two same-named
 * projects apart at a glance (`work/api` vs `scratch/api`). Either separator,
 * trailing separators ignored. A project at a drive root returns the drive
 * (`D:`); a bare name with no parent returns null, so the row shows nothing
 * rather than an invented folder.
 */
export function parentFolder(path: string): string | null {
    const trimmed = path.replace(/[\\/]+$/, "")
    const parts = trimmed.split(/[\\/]+/).filter((x) => x.length > 0)
    if (parts.length < 2) return null
    return parts[parts.length - 2]
}

/**
 * The rows in walk order, resolved to projects. An id whose project has gone
 * (removed mid-walk) is dropped rather than drawn as a blank row; the store's
 * cycle drops it from the order on the next tap for the same reason. The
 * selected index is re-pointed at the same id, or null if that one went.
 */
export function mruRows<P extends { id: string }>(
    order: string[],
    index: number,
    projects: P[]
): { rows: P[]; selected: number | null } {
    const byId = new Map(projects.map((p) => [p.id, p] as const))
    const rows: P[] = []
    let selected: number | null = null
    order.forEach((id, i) => {
        const p = byId.get(id)
        if (!p) return
        if (i === index) selected = rows.length
        rows.push(p)
    })
    return { rows, selected }
}
