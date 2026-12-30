/**
 * Which palette commands can run with no project open, and in what order.
 *
 * On first run `Ctrl+K` pre-selected `Go to Mission` - which the deck refuses
 * with no project - and listed about 25 commands that could not run: new
 * terminals, every agent launch, layouts, search across projects, jump to
 * agent (ux 2026-12-30 #5). With nothing open, the one act is opening a
 * folder, so that is the first and pre-selected row, followed by what works
 * anywhere: appearance, Settings and help. The project-scoped commands are
 * hidden rather than listed as dead: a list of things you cannot do is not a
 * menu.
 *
 * Pure, so the list is pinned by tests/paletteScope.test.ts.
 */

/** Runs with no project: opening one, appearance, app-wide panels and help. */
const ANYWHERE = [
    "act:addproject",
    "theme:",
    "style:",
    "zoom:",
    "act:settings",
    "act:pipelines",
    "act:usage",
    "act:activity",
    "act:shortcuts",
    "act:glossary",
    "act:about"
]

/** Where a command sits in the no-project list, or -1 when it needs a project. */
function anywhereRank(id: string): number {
    return ANYWHERE.findIndex((p) => (p.endsWith(":") ? id.startsWith(p) : id === p))
}

/**
 * The commands to offer. With projects, all of them, unchanged. Without, only
 * the ones that work anywhere, `Open folder…` first; stable within a rank, so
 * the themes keep their own order.
 */
export function scopeCommands<T extends { id: string }>(cmds: T[], hasProjects: boolean): T[] {
    if (hasProjects) return cmds
    return cmds
        .map((c, i) => ({ c, i, r: anywhereRank(c.id) }))
        .filter((x) => x.r >= 0)
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map((x) => x.c)
}
