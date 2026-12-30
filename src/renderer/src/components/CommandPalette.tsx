import { useEffect, useMemo, useRef, useState } from "react"
import { useLayer, useLayerEscape } from "./usePopover"
import { keepTabInside } from "../tabTrap"
import { useStore, SHELL, type TermLayout, type AnySession } from "../store"
import { useSettings, sshCommand } from "../settings"
import { THEMES, STYLES } from "../themes"
import { DECK_VIEWS } from "./ViewKeys"
import { useKeyStatus } from "../keyStatus"
import { type DeckKeyStatus } from "../deck"
import { followRank } from "../missionTail"
import { orderProjects, previousProjectId, isPinned } from "../projectMru"
import { projectSessionCounts, type ProjectSessionCounts } from "../deck"
import { folderMarker, useFolderStates, type FolderMarker } from "../folderStates"
import { declaredFor } from "../declaredSignal"
import type { DeclaredSignal } from "../../../shared/attention"
import { sessionDir, worktreeLeaf } from "../worktree"
import { paletteEmpty } from "../probeView"
import { bestRowIndexDeferring, filterMatches, matchTier, namePathTier, rankByTier } from "../paletteMatch"
import { paletteSettingRows, rankSettingRows, type PaletteSetting } from "../settingsPalette"
import { pointerStep, type PointerAt } from "../hoverSelect"
import { contextMenu } from "../contextmenu"
import { projectContextMenu } from "../projectMenu"
import { projectPathRuns } from "../pathEllipsis"
import { ProjectChip } from "./ProjectChip"
import { StatusFlag } from "./StatusFlag"
import { scopeCommands } from "../paletteScope"
import { Icon } from "./Icon"
import { trackIfAllowed } from "../track"
import { UnreadMark } from "./UnreadMark"
import { useProjectUnread } from "./useProjectUnread"
import type { Project } from "../../../preload/index"
import { useGlossary } from "./GlossaryModal"
import { useProjectScan } from "../runProject"
import { paletteLaunches } from "../paletteLaunch"
import { plural } from "../plural"
import { zoomCommands } from "../zoomKeys"
import { requestSplit } from "./TerminalView"
import { handOffFocus } from "../focusReturn"

/**
 * The ONE search surface: sessions, projects and commands, behind `Ctrl+K`.
 *
 * `ProjectSwitcher` was deleted into this file on 2026-09-14 — 262 lines, ~110
 * lines of CSS, a second chord, a second empty-state vocabulary and three accent
 * spends the accent budget would have had to strike anyway (the `--moss` active
 * ring, the `--accent-soft` group label, the bare accent `●` attention dot). Net
 * concept count: −1. One lookup surface instead of two, one attention vocabulary
 * instead of a card dot plus a prose suffix.
 *
 * THREE FIXED SECTIONS, NEVER RE-ORDERED BY SCORE:
 *
 *     SESSIONS      what needs me
 *     PROJECTS      where do I go
 *     COMMANDS      what can I do
 *
 * which is the deck bar's own reading order one scale up. A typed query
 * FILTERS; it does not re-rank, and it cannot move a row from one section to
 * another. Within SESSIONS the order is `followRank` — `missionTail`'s RANK, the
 * same ladder Mission and Overview sort by — before and after a query; within
 * PROJECTS it is `orderProjects` (pins first, then MRU); within COMMANDS it is
 * authored order, grouped by match strength once a query is typed.
 *
 * That rule is the whole reason this surface is allowed to exist. ROADMAP.md
 * forbids, in terms, "answering 'which agent needs me' a second time, in any
 * form", and a list that interleaves by match score can put a better-matching
 * idle session above an agent blocked on you — a fourth opinion about attention
 * order, arriving through the door marked "no new surface". This is a FINDER:
 * it may SHOW a session's derived status as a row decoration, and it may not
 * invent an order or a count of its own. Every number and every word on these
 * rows is read from something that already owns it:
 *
 *   - `useKeyStatus` for what a session IS — never `s.status`, never `agentStatus`.
 *   - `StatusFlag` / `blockedWord` for the blocked-on-you word.
 *   - `projectSessionCounts` (deck.ts) for the per-project counts, which already
 *     excludes dead and acknowledged sessions correctly.
 *   - `unreadByProject` (store, over `wantKinds`) for a project row's unread
 *     marker - the same `UnreadMark` the topbar and the MRU overlay draw - and
 *     nothing at zero.
 *   - `orderProjects` / `previousProjectId` for project ranking.
 *   - `matchTier` (paletteMatch.ts) as the single matcher. Two match functions
 *     in one ranked list is how one query returns two orderings. Within
 *     COMMANDS - and only there - a stronger match (exact, prefix, word-start,
 *     substring) is listed before a scattered-letters one; authored order holds
 *     inside each tier. Sessions and projects are filtered, never re-ranked.
 *
 * A FOURTH SECTION, SETTINGS, follows COMMANDS, and only once something is
 * typed: a row per Settings section, then a row per setting (settingsIndex.ts).
 * It sits last and is capped, so it never pushes the other three down, and it
 * takes the cursor only when nothing above matched better than scattered
 * letters - `font` lands on "Terminal font family", `term` still lands on
 * "Go to Terminal" (`bestRowIndexDeferring`). Settings has no search box of
 * its own; this is where a setting is found (DESIGN.md: one launcher).
 *
 * There is NO loading state and none may be built: every row is in-memory store
 * state and nothing here awaits IPC.
 */

/** Most Settings rows one query lists. The section is last, so this is its tail. */
const SETTINGS_CAP = 8

interface Command {
    id: string
    title: string
    section: string
    /** Shown right-aligned so the palette teaches the keyboard path, not just runs it. */
    kbd?: string
    run: () => void
}

/** One selectable row, of whichever kind. Headers are not rows and never here. */
type Row =
    | { kind: "session"; id: string; hay: string; session: AnySession; run: () => void }
    | { kind: "project"; id: string; hay: string; project: Project; run: () => void }
    | { kind: "command"; id: string; hay: string; command: Command; run: () => void }
    | { kind: "setting"; id: string; hay: string; setting: PaletteSetting; run: () => void }

/** How well a row answers `q`: a project by name and path apart, any other row by its hay. */
function rowTier(r: Row, q: string): ReturnType<typeof matchTier> {
    return r.kind === "project" ? namePathTier(r.project.name, r.project.path, q) : matchTier(r.hay, q)
}

export function CommandPalette(): JSX.Element {
    const store = useStore()
    const agents = useSettings((s) => s.agents)
    const sshProfiles = useSettings((s) => s.sshProfiles)
    const pipelines = useSettings((s) => s.pipelines)
    const setAppearance = useSettings((s) => s.setAppearance)
    // Subscribed (strings, stable) so the "(current)" marks move with a pick.
    const curTheme = useSettings((s) => s.appearance.theme)
    const curStyle = useSettings((s) => s.appearance.style)
    const openSettings = useSettings((s) => s.openSettings)
    // The session rows below rank and flag on this, not on `s.status`.
    const keyStatusOf = useKeyStatus()
    // Stable slices, every one of them. A selector that built an array or an
    // object here is the getSnapshot loop that neither the build nor the
    // typecheck catches; everything derived from these is derived below.
    const projects = useStore((s) => s.projects)
    const activeId = useStore((s) => s.activeId)
    // The focused session, marked "current" like the active project's row.
    const currentPane = useStore((s) => (s.activeId ? s.activePaneByProject[s.activeId] : undefined))
    // The launcher's scan, so "New" offers only what the launcher would.
    const scan = useProjectScan(projects.find((p) => p.id === activeId)?.path)
    const mru = useStore((s) => s.projectMru)
    const sessionsSlice = useStore((s) => s.sessions)
    const termCwd = useStore((s) => s.termCwd)
    const seen = useStore((s) => s.seen)
    const unread = useProjectUnread()
    const declared = useStore((s) => s.declared)
    const folderStates = useFolderStates((s) => s.states)
    const close = (): void => store.setPaletteOpen(false)
    // What had focus when the palette opened, read during the first render,
    // before the input takes it. Handed to a window a command opens, so its
    // Esc comes back here rather than to <body> (focusReturn.ts).
    const [opener] = useState(() => document.activeElement as HTMLElement | null)

    const [q, setQ] = useState("")
    const [sel, setSel] = useState(0)
    const inputRef = useRef<HTMLInputElement>(null)
    const listRef = useRef<HTMLDivElement>(null)
    const layerRef = useRef<HTMLDivElement>(null)
    const layer = useLayer(true, layerRef)
    useLayerEscape(layer, true, close)
    // Where the pointer last was, so hover-select can tell a mouse that moved
    // from a list that scrolled underneath one that did not. Starts empty on
    // every open, which is what makes the palette appearing under a resting
    // cursor a sighting rather than a selection. See hoverSelect.ts.
    const pointer = useRef<PointerAt | null>(null)

    /** Hover may take the cursor only when the pointer itself moved. */
    const hover = (idx: number, e: { clientX: number; clientY: number }): void => {
        const step = pointerStep(pointer.current, { x: e.clientX, y: e.clientY })
        pointer.current = step.at
        if (step.moved) setSel(idx)
    }

    useEffect(() => {
        const prev = document.activeElement as HTMLElement | null
        inputRef.current?.focus()
        // Give the keyboard back to whatever had it (a terminal, usually).
        // Without this, Esc over a focused terminal left focus on <body>. A
        // frame later, so a command that moved focus itself keeps its choice:
        // only a focus that fell to <body> is restored.
        return () => {
            requestAnimationFrame(() => {
                const now = document.activeElement
                if ((now === null || now === document.body) && prev?.isConnected) prev.focus()
            })
        }
    }, [])

    // Main's applied interface zoom, for the reset row's "(now 125%)".
    // undefined until answered, null when the ask failed: neither names a number.
    const [uiZoom, setUiZoom] = useState<number | null | undefined>(undefined)
    useEffect(() => {
        window.api.zoom.get().then(setUiZoom, () => setUiZoom(null))
    }, [])
    const view = useStore((s) => s.view)
    const terminalView = view === "terminal"

    // A boolean, not the list: the commands only need to know whether any
    // project exists, and a primitive keeps the memo below from rebuilding on
    // every project edit.
    const hasProjects = projects.length > 0
    const commands = useMemo<Command[]>(() => {
        const cmds: Command[] = []
        // Every deck view (derived from DECK_VIEWS so new views show up here),
        // carrying the chord the deck key itself advertises - the index IS
        // Ctrl+1..N, so the two cannot disagree. Tasks is one of them again.
        DECK_VIEWS.forEach((v, i) =>
            cmds.push({
                id: "view:" + v.view,
                section: "Go to",
                title: "Go to " + v.name,
                kbd: `Ctrl+${i + 1}`,
                run: () => store.setView(v.view)
            })
        )

        cmds.push({ id: "new:shell", section: "New", title: "New terminal (shell)", run: () => store.newTab(SHELL) })
        for (const { preset: a, title, kind } of paletteLaunches(agents, scan)) {
            cmds.push({
                id: "new:" + a.id,
                section: "New",
                title,
                // A command runs in a plain shell, as its launcher card does.
                run: () => (kind === "command" ? store.newTab(SHELL, a.command || undefined, a.name) : store.newTab(a.id))
            })
            if (kind === "agent" && a.resumeArgs)
                cmds.push({
                    id: "resume:" + a.id,
                    section: "New",
                    title: `Resume ${a.name} (${a.resumeArgs})`,
                    run: () => store.newTab(a.id, `${a.command} ${a.resumeArgs}`)
                })
        }
        for (const p of sshProfiles)
            cmds.push({
                id: "ssh:" + p.id,
                section: "New",
                title: `SSH: ${p.label}`,
                run: () => store.newTab(SHELL, sshCommand(p), p.label)
            })

        const layouts: TermLayout[] = ["tabs", "grid"]
        for (const l of layouts)
            cmds.push({
                id: "layout:" + l,
                section: "Layout",
                title: "Layout: " + l[0].toUpperCase() + l.slice(1),
                run: () => {
                    store.setView("terminal")
                    store.setTermLayout(l)
                }
            })
        // Overview was the one layout with no palette entry, so the only surface
        // that answers an agent's permission prompt WITHOUT opening its terminal
        // was reachable solely as the fourth state of an unlabelled cycling icon.
        // Titled for what you would actually search for - approve, deny, all
        // projects - not just "overview".
        cmds.push({
            id: "layout:overview",
            section: "Layout",
            title: "Live board - every terminal across projects, approve or deny without opening one",
            run: () => store.openLiveBoard()
        })

        for (const t of Object.values(THEMES))
            cmds.push({
                id: "theme:" + t.id,
                section: "Theme",
                // Marked like the current project is, so the list says where you are.
                title: "Theme: " + t.label + (curTheme === t.id ? " (current)" : ""),
                run: () => setAppearance({ theme: t.id })
            })

        for (const s of Object.values(STYLES))
            cmds.push({
                id: "style:" + s.id,
                section: "Style",
                title: "Style: " + s.label + (curStyle === s.id ? " (current)" : ""),
                run: () => setAppearance({ style: s.id })
            })

        for (const z of zoomCommands(uiZoom, terminalView))
            cmds.push({ id: z.id, section: "View", title: z.title, kbd: z.kbd, run: () => void window.api.zoom.step(z.step) })

        // `Switch project…` is gone: you cannot navigate to the surface you are
        // standing in, and the projects are rows above this section now.
        //
        // Searching "recent project" found nothing: the walk-back existed only as a
        // key binding. One tap here is the plain flip, which is what a palette run
        // can express - holding to cycle needs the keyboard.
        cmds.push({ id: "act:recent", section: "Actions", title: "Recent project - flip back", kbd: "Ctrl+Shift+K", run: () => store.switchToPreviousProject() })
        cmds.push({ id: "act:search", section: "Actions", title: "Search across projects", kbd: "Ctrl+Shift+F", run: () => store.setSearchOpen(true) })
        cmds.push({ id: "act:pending", section: "Actions", title: "Jump to the agent waiting longest", kbd: "Ctrl+Shift+J", run: () => store.jumpToPending() })
        cmds.push({ id: "act:review-panel", section: "Actions", title: "Review with agents… — reviewers read the diff (uses agent sessions)", kbd: "Ctrl+Shift+R", run: () => store.setReviewOpen(true) })
        cmds.push({ id: "act:zoom", section: "Actions", title: "Zoom the focused pane", kbd: "Ctrl+Shift+Z", run: () => { store.setView("terminal"); store.toggleZoomPane() } })
        // F1 listed both split chords and searching "split" found nothing. Through
        // requestSplit, so the palette is refused exactly where the chord is.
        cmds.push({ id: "act:split-right", section: "Actions", title: "Split right", kbd: "Ctrl+Shift+\\", run: () => { store.setView("terminal"); requestSplit("row", SHELL) } })
        cmds.push({ id: "act:split-down", section: "Actions", title: "Split down", kbd: "Ctrl+Shift+-", run: () => { store.setView("terminal"); requestSplit("col", SHELL) } })
        cmds.push({ id: "act:reopen", section: "Actions", title: "Reopen the last closed session", run: () => store.reopenLastClosed() })
        cmds.push({ id: "act:composer", section: "Actions", title: "Open prompt composer", kbd: "Ctrl+Shift+I", run: () => { store.setView("terminal"); store.setComposerOpen(true) } })
        // These panels existed only as unlabelled deck icons, so searching
        // "usage" / "cost" / "pipeline" in the palette found nothing.
        cmds.push({ id: "act:usage", section: "Actions", title: "AI usage — tokens & cost", run: () => store.setUsageOpen(true) })
        cmds.push({ id: "act:pipelines", section: "Actions", title: "Edit pipelines…", run: () => openSettings("pipelines") })
        cmds.push({ id: "act:settings", section: "Actions", title: "Open Settings", run: () => openSettings() })
        cmds.push({ id: "act:addproject", section: "Actions", title: "Open folder…", kbd: "Ctrl+O", run: () => store.addProject() })
        cmds.push({ id: "act:extend", section: "Actions", title: "Extend agent — skills & agents…", run: () => store.setExtendOpen(true) })
        for (const p of pipelines)
            cmds.push({
                id: "pipeline:" + p.id,
                section: "Pipelines",
                title: "Run pipeline: " + p.name,
                run: () => store.runPipeline(p.id)
            })
        cmds.push({ id: "act:worktrees", section: "Actions", title: "Worktrees - new agent in a worktree", run: () => store.setWorktreesOpen(true) })
        cmds.push({
            id: "act:review-project",
            section: "Actions",
            title: "Diff — uncommitted changes in the active project",
            run: () => {
                const p = store.activeProject()
                if (p) store.openChanges(p.path, p.name)
            }
        })
        cmds.push({ id: "act:activity", section: "Actions", title: "Open activity feed", run: () => store.setActivityOpen(true) })
        cmds.push({ id: "act:shortcuts", section: "Help", title: "Keyboard shortcuts (F1)", run: () => store.setShortcutsOpen(true) })
        cmds.push({
            id: "act:glossary",
            section: "Help",
            title: "Glossary - what DevDeck's words mean (Shift+F1)",
            run: () => useGlossary.getState().setOpen(true)
        })
        // Help -> About lives in the native menu, which is hidden until Alt;
        // this is the same facts' home inside the app.
        cmds.push({ id: "act:about", section: "Help", title: "About DevDeck - version and diagnostics", run: () => openSettings("about") })
        return scopeCommands(cmds, hasProjects)
    }, [agents, scan, sshProfiles, pipelines, store, setAppearance, openSettings, curTheme, curStyle, hasProjects, uiZoom, terminalView])

    // Per-project session counts, derived in deck.ts. The attention count is a
    // NAG, so it excludes a session with no process behind it (`s.status`
    // outlives the process) and one you have already looked at - without either
    // of those touching what the session IS.
    const counts = useMemo(
        () => projectSessionCounts(sessionsSlice(), keyStatusOf, seen),
        [sessionsSlice, keyStatusOf, seen]
    )

    // Ranked and flagged on the DERIVED status. `s.status` is what the agent
    // last did and outlives the process, so the palette used to float dead
    // sessions to the top and append "needs you" to them - the one claim this
    // product cannot get wrong, in the one surface that is a keyboard away from
    // anywhere. A session with no process sorts LAST but is still listed and
    // still selectable: jumping to it is how you start it again.
    const sessionRows = useMemo<Row[]>(() => {
        const rank = (x: AnySession): number => followRank(keyStatusOf(x))
        return [...sessionsSlice()]
            .sort((a, b) => rank(a) - rank(b))
            .map((s) => {
                const leaf = worktreeLeaf(sessionDir(termCwd[s.termId], s.projectPath), s.projectPath)
                return {
                    kind: "session" as const,
                    id: "go:" + s.termId,
                    // Name, project and worktree leaf are all searchable, so
                    // typing a branch name reaches its session.
                    hay: `${s.sessionName} ${s.projectName} ${leaf ?? ""}`,
                    session: s,
                    run: () => store.jumpToTerm(s.termId)
                }
            })
    }, [sessionsSlice, keyStatusOf, termCwd, store])

    const projectRows = useMemo<Row[]>(() => {
        // A legacy `group` is no longer searched: a match on text the row does
        // not show reads as a false hit. Pins replaced groups.
        return orderProjects(projects, mru).map((p) => ({
            kind: "project" as const,
            id: "proj:" + p.id,
            hay: `${p.name} ${p.path}`,
            project: p,
            run: () => store.setActiveProject(p.id)
        }))
    }, [projects, mru, store])

    // Static data (the sections and the registry), so built once. Off Windows
    // Git Bash path is not rendered, so it is not offered.
    const settingRows = useMemo<Row[]>(
        () =>
            paletteSettingRows(window.api.windowsBuild !== undefined).map((r) => ({
                kind: "setting" as const,
                id: r.id,
                hay: r.hay,
                setting: r,
                run: () => openSettings(r.section, r.focusId)
            })),
        [openSettings]
    )

    const commandRows = useMemo<Row[]>(
        () =>
            commands.map((c) => ({
                kind: "command" as const,
                id: c.id,
                hay: c.title,
                command: c,
                run: c.run
            })),
        [commands]
    )

    // Three filtered lists, each keeping its OWN order. Nothing here compares a
    // row of one kind against a row of another; that is the anti-disagreement
    // rule, expressed as three separate arrays that are only ever concatenated
    // in a fixed order.
    const sections = useMemo(() => {
        const hay = (r: Row): string => r.hay
        return [
            { label: "Sessions", rows: filterMatches(sessionRows, q, hay) },
            // Name and path are matched apart: a path's letters scatter under
            // any short query, so the path counts only when typed contiguously.
            { label: "Projects", rows: projectRows.filter((r) => rowTier(r, q) !== null) },
            // Commands carry no attention or recency claim, so match strength
            // may order them: `Reopen` must list "Reopen the last closed
            // session" above Live board's long title, which only contains the
            // letters r-e-o-p-e-n scattered. The command list is long and every
            // kind shares one cap, so the slice lands on the section that can
            // afford it.
            { label: "Commands", rows: rankByTier(commandRows, q, hay).slice(0, 100) },
            // Only for a typed query: with nothing typed this would be fifty
            // rows of Settings under the list the palette was opened for.
            { label: "Settings", rows: q.trim() ? rankSettingRows(settingRows, q, SETTINGS_CAP) : [] }
        ].filter((s) => s.rows.length > 0)
    }, [sessionRows, projectRows, commandRows, settingRows, q])

    /** Every selectable row, in render order. Headers are not in here. */
    const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections])

    /** Where each section's first row sits in `rows`, so a header costs no index. */
    const offsets = useMemo(() => {
        let n = 0
        return sections.map((s) => {
            const at = n
            n += s.rows.length
            return at
        })
    }, [sections])

    useEffect(() => {
        if (sel >= rows.length) setSel(0)
    }, [rows, sel])

    // Preselect the PREVIOUSLY USED PROJECT while the query is empty, so
    // `Ctrl+K, Enter` is still the instant flip back to where you just were.
    // That gesture is the one this product has that is genuinely learned, and
    // losing it in the merge would be a regression dressed as a redesign. Once
    // the user types, selection goes to the first row of the first section that
    // matched AS WELL AS anything else did - the top SESSION when a session
    // matched best or tied, but not a project whose path merely contains the
    // typed letters scattered when a command's title starts with them. That is
    // the cursor, not a ranking: the sections themselves never move.
    useEffect(() => {
        // Trimmed, as the matcher trims: a query of spaces filters nothing, so
        // it is the empty query and keeps the flip-back preselect.
        if (q.trim() !== "") {
            setSel(bestRowIndexDeferring(rows, q, (r) => r.hay, (r) => r.kind === "setting", (r) => rowTier(r, q)))
            return
        }
        const prev = previousProjectId(mru, activeId)
        const idx = prev ? rows.findIndex((r) => r.id === "proj:" + prev) : -1
        setSel(idx >= 0 ? idx : 0)
        // Only when the query changes (mount / cleared search) - not on MRU or
        // session churn, which would steal the cursor mid-keystroke.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q])

    // Keep the cursor on screen. The list scrolls (70vh), and a preselected
    // project or a `not-running` session sorting last is routinely below the
    // fold — a selection you cannot see is a selection Enter runs blind.
    useEffect(() => {
        listRef.current
            ?.querySelector<HTMLElement>(".palette-item.sel")
            ?.scrollIntoView({ block: "nearest" })
    }, [sel, rows])

    const exec = (r?: Row): void => {
        if (!r) return
        // Only the fixed command ids are logged; a session/project row or a
        // dynamic id (new:<agent>, theme:<id>...) fails the allow-list and is skipped.
        if (r.kind === "command") trackIfAllowed(`palette.run:${r.id}`)
        if (opener && opener !== document.body) handOffFocus(opener)
        r.run()
        close()
    }

    const notice = paletteEmpty(projects.length, q, rows.length)

    return (
        <div className="switcher-backdrop" onMouseDown={close}>
            <div
                ref={layerRef}
                className="palette"
                role="dialog"
                aria-modal="true"
                aria-label="Command palette"
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                    // The 1-9 digit pick died with the switcher grid. In a mixed
                    // list a digit names whichever KIND landed at that index - an
                    // identity that is really a position, which is the argument
                    // `shortSessionLabel`'s own doc makes against launch-order
                    // numerals.
                    keepTabInside(e.currentTarget, e)
                    // Nothing matched: the arrows have nowhere to go, and
                    // `Math.min(rows.length - 1, …)` would park the cursor on -1.
                    if (!rows.length) return
                    if (e.key === "ArrowDown") {
                        e.preventDefault()
                        setSel((n) => Math.min(rows.length - 1, n + 1))
                    } else if (e.key === "ArrowUp") {
                        e.preventDefault()
                        setSel((n) => Math.max(0, n - 1))
                    } else if (e.key === "Enter") {
                        e.preventDefault()
                        exec(rows[sel])
                    }
                }}
            >
                <div className="switcher-head">
                    <input
                        ref={inputRef}
                        className="switcher-search"
                        // The list is a listbox and the cursor never leaves this
                        // input, so the active row is announced from here.
                        role="combobox"
                        aria-expanded
                        aria-controls="palette-list"
                        aria-activedescendant={rows[sel] ? "palette-row-" + sel : undefined}
                        placeholder="Find a session, a project or a command…"
                        value={q}
                        // No setSel here: the [q] effect above places the
                        // cursor on the best match, and a reset to 0 in the same
                        // batch would be overwritten anyway.
                        onChange={(e) => setQ(e.target.value)}
                    />
                    {/* The one piece of switcher chrome that survives, because
                        Ctrl+O is a chord few people have met. One verb for one
                        act: this button, the palette entry, the deck control,
                        Ctrl+O and the OS dialog's own title all read `Open
                        folder`. Not on first run: there the Commands list
                        opens on the same act, preselected and showing Ctrl+O,
                        and two "Open folder…" a row apart asked which one was
                        real (ux 2027-01-05 #8). */}
                    {hasProjects && (
                        <button
                            className="switcher-add"
                            data-tip="Open a folder as a project (Ctrl+O)"
                            onClick={() => {
                                void store.addProject()
                                close()
                            }}
                        >
                            Open folder…
                        </button>
                    )}
                </div>
                <div
                    className="palette-list"
                    ref={listRef}
                    id="palette-list"
                    role="listbox"
                    aria-label="Find anything"
                >
                    {notice?.kind === "no-projects" && (
                        <div className="muted switcher-empty">No projects yet. Open a folder to start.</div>
                    )}
                    {sections.map((section, si) => (
                        <div key={section.label} className="palette-group">
                            {/* Presentational and skipped by the arrow keys: a
                                header is not a destination. One header per group
                                replaces the per-row section label the palette
                                used to carry, which is a net subtraction at any
                                list longer than three rows. */}
                            <div className="palette-head" aria-hidden="true">
                                {section.label}
                            </div>
                            {section.rows.map((r, ri) => {
                                const idx = offsets[si] + ri
                                return (
                                    <div
                                        key={r.id}
                                        id={"palette-row-" + idx}
                                        role="option"
                                        aria-selected={idx === sel}
                                        className={"palette-item" + (idx === sel ? " sel" : "")}
                                        onMouseMove={(e) => hover(idx, e)}
                                        onClick={() => exec(r)}
                                        onContextMenu={
                                            r.kind === "project"
                                                ? (e) => contextMenu(e, projectContextMenu(r.project.id))
                                                : undefined
                                        }
                                    >
                                        {r.kind === "session" && (
                                            <SessionRow
                                                session={r.session}
                                                status={keyStatusOf(r.session)}
                                                leaf={worktreeLeaf(
                                                    sessionDir(termCwd[r.session.termId], r.session.projectPath),
                                                    r.session.projectPath
                                                )}
                                                said={declaredFor(
                                                    declared,
                                                    r.session.termId,
                                                    keyStatusOf(r.session)
                                                )}
                                                current={r.session.termId === currentPane}
                                            />
                                        )}
                                        {r.kind === "project" && (
                                            <ProjectRow
                                                project={r.project}
                                                current={r.project.id === activeId}
                                                counts={counts[r.project.id]}
                                                unread={unread[r.project.id] ?? 0}
                                                marker={folderMarker(folderStates[r.project.id])}
                                            />
                                        )}
                                        {r.kind === "setting" && (
                                            <>
                                                <span className="palette-title">{r.setting.title}</span>
                                                {r.setting.meta && (
                                                    <span className="palette-dim">{r.setting.meta}</span>
                                                )}
                                            </>
                                        )}
                                        {r.kind === "command" && (
                                            <>
                                                <span className="palette-title">{r.command.title}</span>
                                                {r.command.kbd && (
                                                    <span className="palette-kbd">{r.command.kbd}</span>
                                                )}
                                            </>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    ))}
                    {notice?.kind === "no-match" && (
                        <div className="muted switcher-empty">
                            No session, project or command matches{" "}
                            {/* A machine-readable value inside a sentence -> mono,
                                and it wraps, so a pasted Windows path cannot
                                widen the palette. */}
                            <code className="switcher-empty-q">{notice.query}</code>.
                        </div>
                    )}
                </div>
                <div className="overlay-foot muted small">↑↓ to move · Enter to open · Esc to close</div>
            </div>
        </div>
    )
}

/**
 * A session, rendered in the full status vocabulary instead of a prose suffix.
 *
 * The title used to be string-concatenated — `Go to claude · devdeck - needs
 * you` — which is the one surface in the app that said a session's state in
 * words nobody else uses, with no dot at all. It is the real `.tab-dot` now, in
 * the same five forms as the deck key, and the real `StatusFlag`: this row is
 * one more surface RENDERING the vocabulary rather than paraphrasing it.
 *
 * `not-running` gets the flat bar and the words `not running` where the flag
 * would be, in `--muted`. `StatusFlag` deliberately returns nothing for it — it
 * says nothing is listening, which is not "blocked on you" — so the words are
 * spelled here, in the muted ink that means a fact rather than an act.
 */
function SessionRow({
    session,
    status,
    leaf,
    said,
    current
}: {
    session: AnySession
    status: DeckKeyStatus
    /** The worktree's leaf directory, or null in the project's own tree. */
    leaf: string | null
    /** The agent's own declaration for this status, or null if DevDeck inferred it. */
    said: DeclaredSignal | null
    /** The focused session of the active project - where you are. */
    current: boolean
}): JSX.Element {
    return (
        <>
            {/* A shell keeps its own single form: it is not an agent, so none of
                the five agent forms apply to it. */}
            <span className={session.isAgent ? "tab-dot claude status-" + status : "tab-dot shell"} />
            <span className="palette-title">{session.sessionName}</span>
            <span className="palette-dim">· {session.projectName}</span>
            {/* Sans for names, mono for values. Present ONLY when the session's
                directory is not the project root - the marker only ever adds, so
                its presence is the signal. */}
            {leaf && <span className="palette-branch">· {leaf}</span>}
            {status === "attention" && <span className="claude-attn">!</span>}
            <StatusFlag status={status} said={said} />
            {status === "not-running" && <span className="palette-dim">not running</span>}
            {current && <span className="palette-dim palette-current">current</span>}
        </>
    )
}

/**
 * A project row, carrying exactly what the switcher card carried and no more.
 *
 * The wants marker is `UnreadMark` - agents in this project that started
 * wanting you since your last visit - the same component the topbar project
 * button and the MRU overlay draw, so the three cannot disagree. It replaced
 * `⚑ n want you` here (an attention-only count that ignored visits and so said
 * something different from the topbar's number about the same project). The
 * current project never carries it: its sessions are on the deck. Nothing at zero.
 *
 * The path is `--muted`, not `--faint`: 4.25 / 4.25 / 4.13 on `--bg-2` is under
 * the text floor.
 *
 * A MARKER IS NOT A GATE. A missing-folder row still selects and still activates
 * the project; `FolderNotice` is what explains. The `UNCHECKED` pill is solid and
 * leaves the chip at full colour, because only our knowledge is qualified.
 */
function ProjectRow({
    project,
    current,
    counts,
    unread,
    marker
}: {
    project: Project
    /** The active project - it was only the pre-highlighted first row before. */
    current: boolean
    counts: ProjectSessionCounts | undefined
    /** Unread wants here (0 for the current project - see unreadByProject). */
    unread: number
    marker: FolderMarker | null
}): JSX.Element {
    // The leaf is the project's folder name, the one segment that must survive -
    // unless it IS the title, which already shows it (`projectPathRuns`).
    const path = projectPathRuns(project.path, project.name)
    return (
        <>
            <ProjectChip project={project} size="sm" />
            <span className="palette-title">{project.name}</span>
            {/* Pinned is shown in form (a pin glyph) and not by colour, and
                named for a screen reader; it is also why the row sits where
                it does while the rest of the list moves by recency. */}
            {isPinned(project) && (
                <span className="palette-dim palette-pin" role="img" aria-label="Pinned" data-tip="Pinned to the top of this list">
                    <Icon name="pin" size={11} />
                </span>
            )}
            {/* Middle ellipsis: the head gives up characters first, so the
                parent folder and the leaf - what tells siblings apart - stay. */}
            <span
                className={"palette-path" + (marker?.state === "missing" ? " folder-missing" : "")}
                data-tip={project.path}
            >
                <span className="palette-path-dir">
                    <span className="palette-path-head">{path.head}</span>
                    <span className="palette-path-parent">{path.parent}</span>
                </span>
                {path.leaf !== null && <span className="palette-path-leaf">{path.leaf}</span>}
            </span>
            {marker && (
                <span className={"probe-tag" + (marker.qualified ? " qualified" : "")}>
                    {marker.pill}
                </span>
            )}
            {counts && (
                <span className="palette-dim">
                    {plural(counts.terms, "terminal")}
                    {counts.agents ? ` · ${plural(counts.agents, "agent")}` : ""}
                </span>
            )}
            {/* A word, not a dot: dots are session status on this row's
                neighbours. --muted rather than --faint because --faint is
                under the text floor on --bg-2 (see .palette-dim). */}
            {current && <span className="palette-dim palette-current">current</span>}
            <UnreadMark count={current ? 0 : unread} scope="project" />
        </>
    )
}
