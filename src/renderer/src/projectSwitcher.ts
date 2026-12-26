import { orderProjects } from "./projectMru"
import type { MenuItem } from "./contextmenu"
import type { MainView } from "./store"

/**
 * The visible project list behind the top bar's project name.
 *
 * Seeing and switching projects used to need the Ctrl+K palette, where your
 * projects sit among ~50 commands and a session can out-rank the project you
 * typed. A stranger with two projects found no list anywhere. This is that list:
 * every project, in the palette's own order (pins, then most recent), the one
 * you are in marked with the switcher's `●`, then the two ways out.
 *
 * Pure - the actions are passed in - so the order and the marking are tested
 * without a renderer.
 */
export function projectSwitcherItems<P extends { id: string; name: string; pinnedAt?: number }>(
    projects: P[],
    activeId: string | null,
    mru: string[],
    act: { open: (id: string) => void; openFolder: () => void; search: () => void }
): MenuItem[] {
    const rows: MenuItem[] = orderProjects(projects, mru).map((p) =>
        p.id === activeId
            ? // Disabled rather than a no-op click: choosing the project you are
              // already in is not a switch, and a live item that does nothing
              // reads as broken.
              { label: `● ${p.name}`, disabled: true }
            : { label: p.name, onClick: () => act.open(p.id) }
    )
    return [
        ...rows,
        { separator: true },
        { label: "Open folder… (Ctrl+O)", onClick: act.openFolder },
        { label: "Search everything… (Ctrl+K)", onClick: act.search }
    ]
}

/**
 * Where a project opened from Mission lands.
 *
 * `setActiveProject` restores the view you last used in that project, and when
 * that view is Mission - the screen you clicked from - the click changed only
 * the top bar's name, which read as "nothing happened". Mission is the
 * cross-project screen; opening ONE project from it means leaving it, so land on
 * Terminal, the default for a project.
 */
export function viewOnOpenFromMission(restored: MainView): MainView {
    return restored === "mission" ? "terminal" : restored
}
