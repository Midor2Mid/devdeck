import { useStore } from "../store"
import { useContextMenu } from "../contextmenu"
import { projectContextMenu } from "../projectMenu"
import { runOffReason, useRunConfig } from "../runProject"
import { Enso } from "./Enso"
import { Icon } from "./Icon"
import { DECK_VIEWS } from "./ViewKeys"
import { ProjectChip } from "./ProjectChip"
import { useFolderStates } from "../folderStates"
import { UnreadMark } from "./UnreadMark"
import { useProjectUnread } from "./useProjectUnread"
import { unreadTotal } from "../projectUnread"
import { projectSwitcherItems } from "../projectSwitcher"
import { chordFor } from "../../../shared/chords"

export function Topbar(): JSX.Element {
    const view = useStore((s) => s.view)
    const project = useStore((s) => s.activeProject())
    const setPaletteOpen = useStore((s) => s.setPaletteOpen)
    const projects = useStore((s) => s.projects)
    const addProject = useStore((s) => s.addProject)
    const setActiveProject = useStore((s) => s.setActiveProject)
    const activeId = useStore((s) => s.activeId)
    const mru = useStore((s) => s.projectMru)
    const runCommandTab = useStore((s) => s.runCommandTab)
    const run = useRunConfig(project?.path)
    const folder = useFolderStates((s) => (project ? s.states[project.id] : undefined))
    // Agents in OTHER projects that started wanting you since you were last
    // there. The deck's own keys only show the active project, so without this
    // a blocked agent elsewhere was visible only on Mission or the Live board.
    const unread = unreadTotal(useProjectUnread())
    const termLayout = useStore((s) => s.termLayout)
    // The Live board renders in Terminal's stage but belongs to Mission.
    const viewLabel =
        view === "terminal" && termLayout === "overview"
            ? "Mission · Live board"
            : DECK_VIEWS.find((v) => v.view === view)?.name

    /**
     * Why Run is off - and never the wrong reason.
     *
     * `useRunConfig` looks for a package.json / .sln / go.mod in the project
     * folder, so a folder that is not there produces exactly the same empty
     * answer as a folder with no start command, and this said "No runnable
     * project type detected" for both: a claim about the project's contents,
     * made about contents nobody could read. `missing` is the only state that
     * earns the folder sentence - `unchecked` means we could not look, which
     * is not evidence about the folder.
     */
    const runOff = runOffReason(!!project, folder)

    /** Drop the project list under the name button. */
    const openSwitcher = (e: { currentTarget: HTMLElement }): void => {
        const r = e.currentTarget.getBoundingClientRect()
        useContextMenu.getState().show(
            r.left,
            r.bottom + 4,
            projectSwitcherItems(projects, activeId, mru, {
                open: (id) => void setActiveProject(id),
                openFolder: () => void addProject(),
                search: () => setPaletteOpen(true)
            })
        )
    }

    return (
        <div className="topbar">
            <div className="topbar-crumb">
                <span className="topbar-brand">
                    <Enso size={18} strokeWidth={2.25} />
                </span>
                {/* `aria-disabled`, not `disabled`: Chromium dispatches no
                    mouse or focus events from a disabled button, so the
                    sentence explaining why Run is off could not be read by
                    hovering, by Tab or by a screen reader - the control that
                    most needs explaining was the one that could not be asked.
                    Per DESIGN.md's disabled-controls rule, the handler is
                    guarded instead and the dimming moved to the attribute. */}
                <button
                    className="topbar-run-btn"
                    onClick={() => run && runCommandTab(run.command, run.command)}
                    aria-disabled={!run || undefined}
                    data-tip={run ? `Run project · ${run.command}` : runOff}
                    data-tip-pos="bottom"
                    aria-label={run ? `Run project (${run.command})` : "Run - " + runOff}
                    // Out of the Tab order with no project: it was the first stop
                    // on an empty app, ahead of the one act there is. Still
                    // hoverable, and still named, through aria-disabled.
                    tabIndex={project ? undefined : -1}
                >
                    <Icon name="play" size={12} />
                </button>
                {/* With no project there is nothing to place you in, so the
                    crumb is not drawn: "No project / Mission" named a view the
                    deck had switched off. What stands in its place is the act,
                    muted - the first-run panel already spends the accent. With
                    no projects at all the act is the folder dialog (the palette
                    would be empty); with projects on file, choosing is. */}
                {project ? (
                    <button
                        className="topbar-proj-btn"
                        aria-haspopup="menu"
                        // A list of your projects, not the palette: the palette
                        // buried them among ~50 commands, and a stranger with two
                        // projects found no list anywhere (audit2 NEWUSER-4).
                        onClick={openSwitcher}
                        // One line, ` · `-separated: `.tip` is `white-space: normal`,
                        // so a newline here would collapse to a space anyway.
                        data-tip={`${project.path} · click to switch project · Ctrl+Shift+K recent (hold to cycle)`}
                        data-tip-pos="bottom"
                    >
                        <ProjectChip project={project} size="sm" />
                        <span className="topbar-proj-name">{project.name}</span>
                        {/* Inside the button on purpose: the click it invites
                            is this one - the palette lists which projects. */}
                        <UnreadMark count={unread} scope="others" />
                    </button>
                ) : (
                    <button
                        className="topbar-proj-btn topbar-proj-none"
                        aria-haspopup={projects.length === 0 ? undefined : "menu"}
                        onClick={(e) => (projects.length === 0 ? void addProject() : openSwitcher(e))}
                        data-tip={projects.length === 0 ? "Open a folder as a project (Ctrl+O)" : "Choose a project"}
                        data-tip-pos="bottom"
                    >
                        <span className="topbar-proj-name">
                            {projects.length === 0 ? "Open a project" : "Choose a project"}
                        </span>
                    </button>
                )}
                {/* The caret used to sit inside the palette button, promising a
                    project menu that did not exist. It became its own control
                    and opens the one project menu (settings, rename, pin, presets,
                    remove) - the same menu as the deck strip label. It is a
                    kebab, not a chevron: a chevron beside a name conventionally
                    means "switch", and switching is the name chip's job. One
                    glyph per affordance. */}
                {project && (
                    <button
                        className="topbar-proj-menu"
                        aria-label={`Project settings for ${project.name}`}
                        aria-haspopup="menu"
                        data-tip="Project settings"
                        data-tip-pos="bottom"
                        onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect()
                            useContextMenu.getState().show(r.left, r.bottom + 4, projectContextMenu(project.id))
                        }}
                    >
                        <Icon name="kebab" size={14} className="topbar-proj-caret" />
                    </button>
                )}
                {project && (
                    <>
                        <span className="crumb-sep">/</span>
                        <span className="crumb-view">{viewLabel}</span>
                    </>
                )}
            </div>
            {/* The chord shown is the one that opens the palette in this view:
                in Terminal a focused shell owns Ctrl+K. The tip names both. */}
            <button
                className="cmd-pill"
                onClick={() => setPaletteOpen(true)}
                data-tip="Find anything — a session, a project, a command (Ctrl+K; Ctrl+Shift+P from a terminal)"
            >
                <Icon name="search" size={14} />
                <span>Search or run…</span>
                <span className="cmd-kbd">{chordFor("palette", { terminalView: view === "terminal" })}</span>
            </button>
        </div>
    )
}
