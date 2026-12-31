import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useStore } from "./store"
import { nextSession } from "./deck"
import { orderByMru } from "./projectMru"
import { decisionSignature, setDecisions } from "./missionTail"
import { useSettings } from "./settings"
import { useToasts, toast } from "./toast"
import { classifyDrop, type DroppedItem } from "./folderDrop"
import { refreshFolderStates } from "./folderStates"
import { remoteSnapshot } from "./remoteSessions"
import { launchFromPhone } from "./phoneLaunch"
import { PersistBlockedBar } from "./components/PersistBlockedBar"
import { FolderNotice } from "./components/FolderNotice"
import { RegionBoundary } from "./components/RegionBoundary"
import { retryableLazy } from "./lazyRetry"
import { Topbar } from "./components/Topbar"
import { Deck } from "./components/Deck"
import { TerminalView } from "./components/TerminalView"
import { BrowserPanel } from "./components/BrowserPanel"
import { NoProjects } from "./components/NoProjects"
import { paneAtIndex, pickInDirection, type PaneDir, type PaneRect } from "./paneNav"
import { DECK_VIEWS, viewKeysLive } from "./components/ViewKeys"
import { SettingsModal } from "./components/SettingsModal"
import { CommandPalette } from "./components/CommandPalette"
import { MruOverlay } from "./components/MruOverlay"
import { ExtendAgentModal } from "./components/ExtendAgentModal"
import { SearchModal } from "./components/SearchModal"
import { ReviewPanel } from "./components/ReviewPanel"
import { MissionControl } from "./components/MissionControl"
import { TaskBoard } from "./components/TaskBoard"
import { ActivityPanel } from "./components/ActivityPanel"
import { UsagePanel } from "./components/UsagePanel"
import { IdeasModal } from "./components/IdeasModal"
import { ProjectEnvModal } from "./components/ProjectEnvModal"
import { CommandsModal } from "./components/CommandsModal"
import { ProjectIdentityModal } from "./components/ProjectIdentityModal"
import { PipelineBar } from "./components/PipelineBar"
import { WorktreesModal } from "./components/WorktreesModal"
import { ChangesModal } from "./components/ChangesModal"
import { PrModal } from "./components/PrModal"
import { Toasts } from "./components/Toasts"
import { ShortcutsModal } from "./components/ShortcutsModal"
import { closeWindows, dialogOpen, pageCovered, toggleWindow, windowsHidden } from "./appWindows"
import { GlossaryLayer, useGlossary } from "./components/GlossaryModal"
import { ConfirmDialog } from "./components/ConfirmDialog"
import { PromptDialog } from "./components/PromptDialog"
import { TooltipLayer } from "./components/Tooltip"
import { ContextMenuLayer } from "./components/ContextMenu"
import { startScrollbackKeeper } from "./scrollbackRuntime"
import { shellOwnsChord } from "../../shared/termClipboard"
import { zoomChordStep } from "./zoomKeys"
import { resizeFromPane } from "./components/SplitView"

/** A key event aimed at a terminal: xterm's input textarea lives inside `.xterm`. */
function inTerminal(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(".xterm") !== null
}

const PANE_DIRS: Record<string, PaneDir> = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down"
}

/**
 * Every mounted pane's box. Only panes actually on screen carry the attribute,
 * so this answers "what can I see" rather than "what exists": in Tabs that is
 * the active tab's panes, and in Grid it is every card, which is what makes
 * directional movement work in both without a special case.
 */
function paneRects(): PaneRect[] {
    return [...document.querySelectorAll<HTMLElement>("[data-term-id]")].map((el) => {
        const r = el.getBoundingClientRect()
        return {
            termId: el.dataset.termId as string,
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom
        }
    })
}

/**
 * The Editor view is the only importer of Monaco (editor API, four language
 * services, sixteen tokenizers): ~4.6 MB of the 6.3 MB entry bundle, parsed on
 * every launch although most sessions never open the Editor. Split out, the
 * entry is ~1.7 MB and time-to-interactive drops ~160 ms (round-8 perf,
 * Experiment A). The price moves to the first Editor visit (~140 ms), shown by
 * `EditorLoading` below. Not prefetched on idle: that would put the same parse
 * back on the main thread at a moment the user did not choose.
 */
const editorChunk = retryableLazy(
    () => import("./components/EditorPanel").then((m) => ({ default: m.EditorPanel })),
    (factory) => lazy(factory)
)

/**
 * Reads the current lazy at render time, so a RegionBoundary retry after a
 * failed chunk load mounts a fresh import instead of the cached rejection.
 */
function EditorPanel(): JSX.Element {
    const Panel = editorChunk.current()
    return <Panel />
}

/**
 * What the Editor view shows while its chunk loads: the panel's own two boxes
 * (tree column, main area) so nothing moves when the real panel replaces it,
 * and a line of muted text that fades in only if the wait is long enough to
 * notice - a 140 ms flash of "Opening..." is noise, a slow disk is not.
 */
function EditorLoading(): JSX.Element {
    return (
        <div className="editor-panel" aria-busy="true">
            <div className="editor-tree" />
            <div className="editor-main">
                <div className="editor-loading muted" role="status">
                    Opening the editor…
                </div>
            </div>
        </div>
    )
}

export function App(): JSX.Element {
    // Slice selectors only — a whole-store subscription here would re-render
    // the entire app tree on every store mutation (pty status flips, drags…).
    const init = useStore((s) => s.init)
    const view = useStore((s) => s.view)
    // Mount the Editor on its first visit and keep it mounted after, so open
    // files and unsaved edits survive view switches exactly as before. Set
    // during render (React's documented derive-from-props pattern) so the
    // first Editor frame already renders the Suspense boundary, with no extra
    // blank commit in between. A restore whose last view is Editor mounts it
    // on the first render.
    const [editorWanted, setEditorWanted] = useState(view === "editor")
    if (view === "editor" && !editorWanted) setEditorWanted(true)
    // The Browser panel's <webview> is a whole extra Chromium guest (~42 MB
    // and a process, measured 2026-12-25), so it too mounts on first visit and
    // stays mounted after, keeping the page and its history across switches.
    const [browserWanted, setBrowserWanted] = useState(view === "browser")
    if (view === "browser" && !browserWanted) setBrowserWanted(true)
    const loadSettings = useSettings((s) => s.load)
    const settingsOpen = useSettings((s) => s.settingsOpen)
    const paletteOpen = useStore((s) => s.paletteOpen)
    const setPaletteOpen = useStore((s) => s.setPaletteOpen)
    const closeSettings = useSettings((s) => s.closeSettings)
    const extendOpen = useStore((s) => s.extendOpen)
    const searchOpen = useStore((s) => s.searchOpen)
    const reviewOpen = useStore((s) => s.reviewOpen)
    const shortcutsOpen = useStore((s) => s.shortcutsOpen)
    const setShortcutsOpen = useStore((s) => s.setShortcutsOpen)
    const activityOpen = useStore((s) => s.activityOpen)
    const usageOpen = useStore((s) => s.usageOpen)
    const ideasOpen = useStore((s) => s.ideasOpen)
    const envEditorProject = useStore((s) => s.envEditorProject)
    const commandsEditorProject = useStore((s) => s.commandsEditorProject)
    const identityEditorProject = useStore((s) => s.identityEditorProject)
    const worktreesOpen = useStore((s) => s.worktreesOpen)
    const changesTarget = useStore((s) => s.changesTarget)
    const prTarget = useStore((s) => s.prTarget)

    // Re-sync the mobile session snapshot whenever sessions/status/projects change.
    const tabsByProject = useStore((s) => s.tabsByProject)
    const agentStatus = useStore((s) => s.agentStatus)
    const termAgents = useStore((s) => s.termAgents)
    // A pty exit and a workspace restore both stamp this, so it is what
    // re-sends the snapshot when a session stops having a process (B4).
    const paneHold = useStore((s) => s.paneHold)
    const projects = useStore((s) => s.projects)
    const projectMru = useStore((s) => s.projectMru)
    const activeId = useStore((s) => s.activeId)
    const sessions = useStore((s) => s.sessions)
    const addProjectByPath = useStore((s) => s.addProjectByPath)

    /**
     * Folder drop, at the app root rather than on the switcher.
     *
     * It lived on the switcher backdrop, so the only way to drop a folder was
     * to first open the picker you were trying to avoid - and the read behind
     * it (`File.path`) had been dead since Electron 32, so it animated and did
     * nothing either way. Here it works with nothing open, and the switcher
     * still receives it because the event bubbles to this element.
     */
    const [folderOver, setFolderOver] = useState(false)
    // dragenter/dragleave fire for every element the pointer crosses inside the
    // window, so a boolean flipped on `dragleave` blinks off over each child.
    // Depth counting is the standard fix and it is why this is a ref, not state.
    const dragDepth = useRef(0)
    const onDrop = useCallback(
        (e: React.DragEvent): void => {
            dragDepth.current = 0
            setFolderOver(false)
            if (!e.dataTransfer.types.includes("Files")) return
            // A child that already took this drop wins: PromptComposer attaches
            // a dropped image and calls preventDefault without stopping
            // propagation, so without this the root would follow a successful
            // attach with "that's a file, not a folder" - two answers to one
            // act, and the wrong one last.
            if (e.defaultPrevented) return
            e.preventDefault()
            // Both reads are synchronous on purpose: `items` is neutered the
            // moment this handler yields, so an `await` before them loses the
            // drop entirely.
            const items: DroppedItem[] = Array.from(e.dataTransfer.items).map((it) => {
                const file = it.getAsFile()
                const entry = it.webkitGetAsEntry?.() ?? null
                return {
                    path: file ? window.api.projects.pathForFile(file) : "",
                    // `webkitGetAsEntry` is what tells a folder from a file
                    // before main is involved; the fallback stays `null`
                    // ("nobody asked"), never `false`.
                    isDirectory: entry ? entry.isDirectory : null
                }
            })
            const verdict = classifyDrop(items)
            if (verdict.kind === "nothing") return
            if (verdict.kind === "file") {
                toast("That's a file, not a folder. DevDeck opens folders.")
                return
            }
            for (const path of verdict.paths) {
                void addProjectByPath(path).then(() => {
                    // Main stats the path and refuses anything that is not a
                    // directory, so a path that never became a project is the
                    // one case the renderer could not classify. Say that much
                    // and no more - the cause is main's to know, and a
                    // damaged projects.json lands here too.
                    if (!useStore.getState().projects.some((p) => p.path === path)) {
                        toast("DevDeck couldn't open that.")
                    }
                })
            }
        },
        [addProjectByPath]
    )

    useEffect(() => {
        // Bare `init()` swallowed every rejection: there is no unhandledrejection
        // handler, so a failed load left the store on module-load defaults and
        // the beforeunload flush below wrote them over the real workspace.
        // Two-argument then: a keeper failure must not be reported as a
        // workspace that failed to load.
        void init().then(
            () => startScrollbackKeeper(),
            (err) => {
                console.error("[app] workspace init failed:", err)
                toast("Could not load your workspace - nothing will be saved this session.")
            }
        )
        loadSettings()
        // Flush any pending debounced writes before the window tears down.
        const flush = (): void => {
            useStore.getState().flush()
            useSettings.getState().flush()
        }
        window.addEventListener("beforeunload", flush)
        return () => window.removeEventListener("beforeunload", flush)
    }, [init, loadSettings])

    // The session snapshot goes to main on every status flip, remote server or
    // not. It used to be gated on `remote.enabled` to save an IPC when nobody
    // was listening — but main is now the only classifier of permission
    // prompts, and status is the half of that it cannot see for itself. Gated,
    // main would mint nothing with remote off and the desktop's own Approve /
    // Deny buttons would silently never appear. Main still broadcasts to the
    // phone only when the server is running.
    // decisionEpoch too: a session's derived status reads main's decision (a
    // waiting agent with a live question "needs you"), and the phone shows that
    // status - without it the phone kept the verdict from before the decision.
    const decisionEpoch = useStore((s) => s.decisionEpoch)
    useEffect(() => {
        window.api.mobile.syncSessions(remoteSnapshot(sessions(), paneHold))
    }, [tabsByProject, agentStatus, termAgents, paneHold, projects, sessions, decisionEpoch])

    /**
     * The folder probe: does each project's path still resolve?
     *
     * Deliberately NOT gated on `document.hidden`, unlike the git poll. What a
     * project IS does not depend on whether anyone is looking at it, and a
     * folder deleted while DevDeck sat in the background must be marked when
     * you come back, not attributed to whatever you click first. The focus
     * listener is what makes that immediate.
     *
     * Nothing renders until the first report lands - a project with no entry in
     * the map gets no marker, which is the honest state while a probe is in
     * flight.
     */
    useEffect(() => {
        if (projects.length === 0) return
        const tick = (): void => void refreshFolderStates()
        tick()
        const iv = setInterval(tick, 15000)
        window.addEventListener("focus", tick)
        return () => {
            clearInterval(iv)
            window.removeEventListener("focus", tick)
        }
    }, [projects])

    /**
     * File -> Open Recent, in both directions.
     *
     * The order is the renderer's: `projectMru` is where a switch is recorded,
     * and `projects.json` knows only when a project was added - so a submenu
     * built in main would have been in the wrong order while calling itself
     * Recent. The active project is left out; it is already open, and its
     * entry would be a no-op at the top of the list.
     */
    useEffect(() => {
        const s = useStore.getState()
        const ids = orderByMru(
            projects.map((p) => p.id),
            s.projectMru
        ).filter((id) => id !== s.activeId)
        const byId = new Map(projects.map((p) => [p.id, p.name]))
        window.api.menu.setRecent(ids.map((id) => ({ id, name: byId.get(id) as string })))
    }, [projects, projectMru, activeId])

    // The menu's chord labels follow the view (shared/chords.ts).
    useEffect(() => {
        window.api.menu.setContext({ terminalView: view === "terminal" })
    }, [view])

    useEffect(() => {
        return window.api.menu.onCommand((cmd) => {
            // File > Find Anything: the palette, from any focus - a replayed
            // Ctrl+K would have gone to a focused terminal's shell.
            if (cmd.command === "palette:open") {
                toggleWindow("palette")
                return
            }
            // Validated here rather than trusted: the menu was built from a
            // list this window sent, but it can be a rebuild behind (a project
            // removed while the menu was open), and `setActiveProject` would
            // otherwise point `activeId` at a project that no longer exists.
            const s = useStore.getState()
            if (s.projects.some((p) => p.id === cmd.projectId)) {
                // Not behind a dialog: it may be about the project you would leave.
                if (dialogOpen()) {
                    toast("Close the open window first, then switch project.")
                    return
                }
                closeWindows()
                void s.setActiveProject(cmd.projectId)
            }
        })
    }, [])

    // Main's classification, straight into missionTail's module cache — no
    // React state holds it: the tiles read it synchronously on their own 1s
    // tick. The store gets only a repaint token, because a decision turns a
    // `waiting` session into `attention` on the deck too (keyStatusFor), and
    // the deck has no tick of its own.
    const lastDecisionSig = useRef("")
    useEffect(
        () =>
            window.api.decisions.onChanged((snap) => {
                setDecisions(snap)
                // A new prompt on a pane whose agent was reported gone: one is there again.
                useStore.getState().pruneAgentGone(snap)
                // Main re-publishes on every session sync (force), mostly with
                // nothing changed. Bumping only on a real change keeps every
                // status reader from repainting for nothing - and is what lets
                // the session sync below depend on the epoch without a loop.
                const sig = decisionSignature(snap)
                if (sig === lastDecisionSig.current) return
                lastDecisionSig.current = sig
                useStore.setState((st) => ({ decisionEpoch: st.decisionEpoch + 1 }))
            }),
        []
    )

    // Main's transcript tally for a Task-board card; the store validates and persists it.
    useEffect(
        () => window.api.boardActivity.onChanged((cardId, summary) => useStore.getState().applyActivity(cardId, summary)),
        []
    )

    // The phone's "+ Agent" / "+ Shell": the desktop's primary agent, started in
    // the background so the PC's view does not move (see phoneLaunch.ts).
    useEffect(
        () =>
            window.api.mobile.onNew(({ projectId, shell, reqId }) => {
                const r = launchFromPhone(projectId, shell === true)
                if (reqId) window.api.mobile.newResult(reqId, r.ok ? undefined : r.reason)
            }),
        []
    )

    // The phone opened a tab that has no process yet (ptys spawn when a pane
    // mounts): put it on screen here so it starts.
    useEffect(() => window.api.mobile.onOpen((termId) => useStore.getState().jumpToTerm(termId)), [])

    // Surface an available / ready update as an actionable toast.
    useEffect(() => {
        // "waiting" repeats whenever the busy count changes; only its start
        // gets a toast. The wait stays visible and cancellable in Settings > About.
        let waiting = false
        return window.api.update.onStatus((s) => {
            const enteredWait = s.state === "waiting" && !waiting
            waiting = s.state === "waiting"
            if (enteredWait) {
                useToasts.getState().push({
                    text: "Update installs when agents are done",
                    actionLabel: "Stop waiting",
                    onAction: () => void window.api.update.cancelWait()
                })
            } else if (s.state === "available") {
                useToasts.getState().push({
                    text: `Update available: ${s.version}`,
                    actionLabel: "Download",
                    onAction: () => void window.api.update.download()
                })
            } else if (s.state === "ready") {
                useToasts.getState().push({
                    text: `Update ${s.version} ready`,
                    actionLabel: "Restart & install",
                    onAction: () => void window.api.update.install()
                })
            }
        })
    }, [])

    // Global shortcuts: Ctrl+O open folder, Ctrl+K find anything,
    // Ctrl+Shift+K previous project, Ctrl+1..N view switch, Ctrl+Tab session
    // cycle. Every one of them is published in shortcuts.ts, which is what the
    // F1 overlay and Settings read — with ONE deliberate exception, the
    // Ctrl+Shift+P alias below.
    // A key that acts on the page does nothing while a window covers it
    // (pageCovered), and one that opens a window does nothing under a dialog
    // that would hide it (windowsHidden).
    useEffect(() => {
        const handler = (e: KeyboardEvent): void => {
            const mod = e.ctrlKey || e.metaKey
            // While the Ctrl+Shift+K walk is open (MruOverlay), two keys belong
            // to it before anything else: Esc drops the walk and stays put, and
            // K with Ctrl still down advances - with or without Shift, because
            // letting go of Shift first is a natural way to hold a chord, and
            // Ctrl+K opening the palette over a live walk would strand it.
            if (useStore.getState().projectCycle) {
                if (e.key === "Escape") {
                    e.preventDefault()
                    e.stopPropagation()
                    useStore.getState().cancelProjectCycle()
                    return
                }
                if (mod && e.code === "KeyK") {
                    e.preventDefault()
                    e.stopPropagation()
                    // OS key-repeat is not a tap: a held K would spin the walk
                    // round the list and Ctrl-release would land anywhere.
                    if (!e.repeat) useStore.getState().cycleProject()
                    return
                }
            }
            // `e.key` as well as `e.code`: the Help menu replays this chord
            // through `sendInputEvent`, which is reliable about `key`.
            // Shift+F1 is the glossary, F1 the shortcuts: help's two halves.
            if ((e.code === "F1" || e.key === "F1") && e.shiftKey) {
                e.preventDefault()
                if (windowsHidden()) return
                const g = useGlossary.getState()
                g.setOpen(!g.open)
                return
            }
            if (e.code === "F1" || e.key === "F1") {
                e.preventDefault()
                if (windowsHidden()) return
                // The glossary paints over the shortcuts, so F1 replaces it
                // rather than opening them where nobody can see them.
                const g = useGlossary.getState()
                const s = useStore.getState()
                s.setShortcutsOpen(g.open || !s.shortcutsOpen)
                if (g.open) g.setOpen(false)
                return
            }
            // Ctrl+= / Ctrl+- / Ctrl+0 zoom the whole interface (View menu).
            // Not in the Terminal view, where the same chords size the
            // terminal's text (TerminalView.tsx) - the one the user is reading -
            // and not from a focused terminal elsewhere (an agent pane in
            // Mission), whose shell owns Ctrl+- and Ctrl+0 as it does in Terminal.
            // Deliberately NOT stopped by pageCovered(): zoom acts on the whole
            // window, the open one included, so nothing out of sight changes,
            // and View > Zoom does the same under any window anyway.
            if (!e.defaultPrevented && useStore.getState().view !== "terminal" && !inTerminal(e.target)) {
                const step = zoomChordStep(e)
                if (step !== null) {
                    e.preventDefault()
                    void window.api.zoom.step(step)
                    return
                }
            }
            // Ctrl+Shift+P - find anything from inside a terminal, where Ctrl+K
            // belongs to the shell (termClipboard.shellOwnsChord). Published
            // again for that reason (audit2 TERMINAL-7); it was an unpublished
            // alias after the palette and switcher merged.
            if (mod && e.shiftKey && e.code === "KeyP") {
                e.preventDefault()
                e.stopPropagation()
                toggleWindow("palette")
                return
            }
            if (mod && e.shiftKey && e.code === "KeyF") {
                const s = useStore.getState()
                // In Terminal view Ctrl+Shift+F belongs to find-in-terminal
                // (TerminalView handles it) — don't also toggle global search.
                if (s.view === "terminal") return
                e.preventDefault()
                e.stopPropagation()
                toggleWindow("search")
                return
            }
            if (mod && e.shiftKey && e.code === "KeyR") {
                const s = useStore.getState()
                // In Browser view Ctrl+Shift+R is hard reload (BrowserPanel
                // handles it), the Ctrl+Shift+F precedent. Review stays in the palette.
                if (s.view === "browser") return
                e.preventDefault()
                e.stopPropagation()
                toggleWindow("review")
                return
            }
            // Ctrl+Shift+I — prompt composer. Handled here rather than in
            // TerminalView so it works from any view (it switches to Terminal
            // first, matching the palette's "Open prompt composer" action).
            if (mod && e.shiftKey && e.code === "KeyI") {
                e.preventDefault()
                e.stopPropagation()
                if (pageCovered()) return
                const s = useStore.getState()
                if (!s.activeId) return
                const open = !s.composerOpen
                if (open) s.setView("terminal")
                s.setComposerOpen(open)
                return
            }
            // Ctrl+Shift+K — recent projects, alt-tab style. One tap is the old
            // instant flip; holding the modifier and tapping again walks further
            // back, committing on release (see the keyup listener below).
            if (mod && e.shiftKey && e.code === "KeyK") {
                e.preventDefault()
                e.stopPropagation()
                // Starting a walk closes the palette, so that one may be open.
                if (pageCovered(true)) return
                if (!e.repeat) useStore.getState().cycleProject()
                return
            }
            // Ctrl+Shift+J — jump to the agent that has been waiting on you
            // longest. Nothing to do with the Inbox drawer this chord was once
            // mislabelled as opening: the drawer is gone, this is not.
            if (mod && e.shiftKey && e.code === "KeyJ") {
                e.preventDefault()
                e.stopPropagation()
                if (pageCovered()) return
                // Doing nothing, silently, read as a broken chord.
                if (!useStore.getState().jumpToPending()) toast("Nothing is waiting on you")
                return
            }
            // Ctrl+Shift+Z — zoom the focused pane to fill the stage, and back.
            if (mod && e.shiftKey && e.code === "KeyZ") {
                const s = useStore.getState()
                if (s.view !== "terminal") return
                e.preventDefault()
                e.stopPropagation()
                if (pageCovered()) return
                s.toggleZoomPane()
                return
            }
            // Alt+1..9 — jump straight to a session in this project, counted the
            // way the tab bar reads. Alt is otherwise unbound here; the window
            // now has a menu bar, but its mnemonics are F and H, so no digit
            // collides with one.
            // Behind a window neither Alt chord is ours, and neither is taken:
            // Alt+Down opens a dropdown in Settings.
            if (e.altKey && !mod && /^Digit[1-9]$/.test(e.code)) {
                if (pageCovered()) return
                const s = useStore.getState()
                if (!s.activeId) return
                const target = paneAtIndex(s.tabsFor(s.activeId), Number(e.code.slice(5)))
                if (!target) return
                e.preventDefault()
                e.stopPropagation()
                s.jumpToTerm(target)
                return
            }
            // Ctrl+Alt+Shift+arrows — move the focused pane's divider that way,
            // 5% a press (splitKeys.ts). The keyboard could make panes and not
            // size them (ux 2027-01-05 #5). Same gates as Alt+arrows below:
            // not behind a window, not while a pane is zoomed over the others.
            if (e.ctrlKey && e.altKey && e.shiftKey && PANE_DIRS[e.code]) {
                if (pageCovered()) return
                const s = useStore.getState()
                if (s.view !== "terminal" || !s.activeId || s.zoomedPane) return
                const from = s.activePane(s.activeId)
                if (!from) return
                // Taken either way, so a lone pane's chord never types into the shell.
                e.preventDefault()
                e.stopPropagation()
                resizeFromPane(from, PANE_DIRS[e.code])
                return
            }
            // Alt+arrows — move focus to the pane in that direction, by what is
            // on screen rather than by the layout tree (see paneNav). Ignored
            // while a pane is zoomed: the other panes are behind the zoom, so
            // "the one to the right" is not a question the screen can answer.
            if (e.altKey && !mod && PANE_DIRS[e.code]) {
                if (pageCovered()) return
                const s = useStore.getState()
                if (s.view !== "terminal" || !s.activeId || s.zoomedPane) return
                const from = s.activePane(s.activeId)
                if (!from) return
                const target = pickInDirection(paneRects(), from, PANE_DIRS[e.code])
                if (!target) return
                e.preventDefault()
                e.stopPropagation()
                s.focusPane(s.activeId, target)
                return
            }
            // A focused terminal keeps the shell's own Ctrl+K (kill line) and
            // Ctrl+O; the app's meaning applies everywhere else. Return without
            // preventDefault so xterm encodes the key for the shell.
            if (shellOwnsChord(e) && inTerminal(e.target)) return
            // Ctrl+K - find anything. It opened the project switcher until
            // 2026-09-14; the switcher was merged INTO the palette, so the chord
            // survives pointing at the one surface that now answers "where is the
            // thing". Unshifted, already the chord the F1 overlay teaches first,
            // and Ctrl+Shift+K / Ctrl+Shift+J are a family around it.
            if (mod && !e.shiftKey && e.key.toLowerCase() === "k") {
                e.preventDefault()
                toggleWindow("palette")
                return
            }
            // Ctrl+O — the folder dialog, in one keystroke. It is the first
            // thing a Windows user tries and until now it did nothing at all.
            // It goes straight to `addProject()` rather than to the switcher:
            // `addProject` already adopts main's activeId, so opening a folder
            // always activates it, and routing through the picker would put the
            // dialog three hops from the chord that names it.
            if (mod && !e.shiftKey && e.key.toLowerCase() === "o") {
                e.preventDefault()
                void useStore.getState().addProject()
                return
            }
            // Ctrl+1..N — switch main view (indexed into the deck view order).
            // Gated on the same predicate the keys are, because it was not: on
            // first run the chord moved the topbar to "Terminal" while the
            // first-run panel stayed up and no key lit, so the app named a view
            // it was not showing. A chord may not reach a control the pointer
            // cannot.
            if (mod && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
                const idx = Number(e.code.slice(5)) - 1
                const dv = DECK_VIEWS[idx]
                if (dv) {
                    e.preventDefault()
                    // Swallowed under a window: switching the view behind it
                    // moves you away from the thing blocking you.
                    if (pageCovered()) return
                    if (!viewKeysLive(useStore.getState().projects)) {
                        // Gating it stopped the app naming a view it was not
                        // showing, but it left the chord answering with nothing
                        // at all - so a refused chord and a chord that does not
                        // exist were indistinguishable. The key answers a click
                        // with the fix rather than the reason; the chord now
                        // gives the same answer, because otherwise a stranger
                        // presses Ctrl+2 twice and concludes the app is broken
                        // when it is only empty.
                        // Keyed like the view keys' own answer, so a chord and
                        // a click replace one toast instead of stacking two.
                        useToasts.getState().push({
                            key: "no-project",
                            text: `No project is open, so ${dv.name} has nothing to show yet.`,
                            actionLabel: "Open folder…",
                            onAction: () => void useStore.getState().addProject()
                        })
                        return
                    }
                    useStore.getState().setView(dv.view)
                    return
                }
            }
            // Ctrl+Tab / Ctrl+Shift+Tab — cycle agent sessions (deck alt-tab).
            if (mod && e.code === "Tab") {
                if (pageCovered()) {
                    e.preventDefault()
                    return
                }
                const s = useStore.getState()
                // Every session, shells included: a cycle that silently skips half
                // the panes is a cycle you cannot trust to reach the one you want.
                const here = s.activeId ? s.activePane(s.activeId) ?? null : null
                const target = nextSession(s.sessions(), here, e.shiftKey ? -1 : 1)
                if (target) {
                    e.preventDefault()
                    s.jumpToTerm(target)
                }
                return
            }
        }
        // Releasing Ctrl lands a project cycle - the held modifier of the
        // Alt+Tab idiom; Shift may come up first without ending the walk. Blur
        // CANCELS: if the window loses focus mid-walk the keyup never arrives,
        // and the walk would sit open with its overlay up. It used to commit,
        // when the walk moved activeId as it went; now nothing has moved until
        // Ctrl comes up, and a walk you never finished is not a choice.
        const release = (e: KeyboardEvent): void => {
            if (e.key === "Control" || e.key === "Meta") {
                useStore.getState().commitProjectCycle()
            }
        }
        const blur = (): void => useStore.getState().cancelProjectCycle()
        window.addEventListener("keydown", handler, true)
        window.addEventListener("keyup", release, true)
        window.addEventListener("blur", blur)
        return () => {
            window.removeEventListener("keydown", handler, true)
            window.removeEventListener("keyup", release, true)
            window.removeEventListener("blur", blur)
        }
    }, [])

    return (
        <div
            className={"app" + (folderOver ? " folder-drop" : "")}
            onDragEnter={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return
                dragDepth.current++
                setFolderOver(true)
            }}
            onDragOver={(e) => {
                // Without preventDefault on dragover the browser refuses the
                // drop and the cursor stays a "no entry" sign.
                if (e.dataTransfer.types.includes("Files")) e.preventDefault()
            }}
            onDragLeave={() => {
                dragDepth.current = Math.max(0, dragDepth.current - 1)
                if (dragDepth.current === 0) setFolderOver(false)
            }}
            onDrop={onDrop}
        >
            <div className="app-body">
                <div className="main">
                    {/* Deliberately no resetKey: the top bar is not view-scoped.
                        Keying it on `view` meant a deterministic throw re-threw
                        on every view switch, so the retry the prop exists to
                        provide was the one action guaranteed to fail. `Try
                        again` on the card is the honest retry here. */}
                    <RegionBoundary
                        title="The top bar hit an error"
                        description="Everything below it still works, and your sessions are still running. Use the deck at the bottom to move around."
                    >
                        <Topbar />
                    </RegionBoundary>
                    <PersistBlockedBar />
                    {/* A marker is not a gate: this bar names the failure and
                        offers the repair, and everything below it keeps
                        working. */}
                    <FolderNotice />
                    <div className="panels">
                        {/* One guard above the whole panel stack: with no project,
                            all eight views resolve to the same panel. Folding
                            first contact into "the no-project empty state" would
                            have left a stranger on Mission, whose empty state is
                            a wall of every listening port on their machine.
                            Nothing is running with zero projects, so unmounting
                            the stack costs no terminal. */}
                        {projects.length === 0 ? (
                            <div className="panel" style={{ display: "flex" }}>
                                <RegionBoundary
                                    title="The welcome panel hit an error"
                                    description="Open a project folder with Ctrl+O, or reload when you get a chance."
                                    resetKey={view}
                                >
                                    <NoProjects />
                                </RegionBoundary>
                            </div>
                        ) : (
                            <>
                        <div className="panel" style={{ display: view === "mission" ? "flex" : "none" }}>
                            <RegionBoundary
                                title="The Mission view hit an error"
                                description="Your terminals and sessions are still running, and every other view still works. Switch away and back to retry this one."
                                resetKey={view}
                            >
                                <MissionControl />
                            </RegionBoundary>
                        </div>
                        <div className="panel" style={{ display: view === "tasks" ? "flex" : "none" }}>
                            <RegionBoundary
                                title="The Tasks view hit an error"
                                description="Your terminals and sessions are still running, and every other view still works. Switch away and back to retry this one."
                                resetKey={view}
                            >
                                <TaskBoard />
                            </RegionBoundary>
                        </div>
                        <div className="panel" style={{ display: view === "terminal" ? "flex" : "none" }}>
                            <RegionBoundary
                                title="The Terminal view hit an error"
                                description="Your terminals and sessions are still running, and every other view still works. Switch away and back to retry this one."
                                resetKey={view}
                            >
                                <TerminalView />
                            </RegionBoundary>
                        </div>
                        <div className="panel" style={{ display: view === "editor" ? "flex" : "none" }}>
                            <RegionBoundary
                                title="The Editor view hit an error"
                                description="Your terminals and sessions are still running, and every other view still works. Switch away and back to retry this one."
                                resetKey={view}
                            >
                                {editorWanted && (
                                    <Suspense fallback={<EditorLoading />}>
                                        <EditorPanel />
                                    </Suspense>
                                )}
                            </RegionBoundary>
                        </div>
                        <div className="panel" style={{ display: view === "browser" ? "flex" : "none" }}>
                            <RegionBoundary
                                title="The Browser view hit an error"
                                description="Your terminals and sessions are still running, and every other view still works. Switch away and back to retry this one."
                                resetKey={view}
                            >
                                {browserWanted && <BrowserPanel />}
                            </RegionBoundary>
                        </div>
                            </>
                        )}
                    </div>
                </div>
                {/* Inside .app-body, not with the overlays below: the drawer
                    and its scrim end where the deck begins, so the deck's tool
                    cluster (More, Settings) stays reachable while it is open. */}
                {activityOpen && <ActivityPanel />}
            </div>
            {/* No resetKey, for the same reason as the top bar: the deck is
                what you switch views WITH, so keying its reset on `view` made
                every attempted retry re-throw. */}
            <RegionBoundary
                compact
                title="The deck stopped"
                description="Your sessions are still running and the view above still works. Try again, or restart DevDeck."
            >
                <Deck />
            </RegionBoundary>
            {/* These three are the overlays a stranger reaches first, and a
                throw in any of them blanked the whole window - the exact failure
                the region boundaries were added to stop. The SEVENTEEN below
                them are still bare and still blank the window; WorktreesModal
                renders {project.name} unguarded and is how a reviewer produced a
                root crash on purpose. Wrapping them is follow-up work, not a
                thing this comment should imply is done. Each boundary sits INSIDE
                its own conditional, so closing the crashed overlay unmounts the
                boundary with it and reopening starts clean. Each therefore
                needs a way out: a crashed modal has taken its own close button
                down with it. */}
            {settingsOpen && (
                <RegionBoundary
                    overlay
                    title="Settings hit an error"
                    description="The rest of the cockpit is untouched and your sessions are still running. Close this and your settings are as you left them."
                    actions={<button onClick={closeSettings}>Close settings</button>}
                >
                    <SettingsModal />
                </RegionBoundary>
            )}
            {paletteOpen && (
                <RegionBoundary
                    overlay
                    title="Find anything hit an error"
                    description="Nothing ran, nothing changed, and your sessions are still running. Close this and use the top bar and the menus instead."
                    actions={<button onClick={() => setPaletteOpen(false)}>Close</button>}
                >
                    <CommandPalette />
                </RegionBoundary>
            )}
            {extendOpen && <ExtendAgentModal />}
            {searchOpen && <SearchModal />}
            {reviewOpen && <ReviewPanel />}
            {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
            <GlossaryLayer />
            {usageOpen && <UsagePanel />}
            {ideasOpen && <IdeasModal />}
            {envEditorProject && <ProjectEnvModal />}
            {commandsEditorProject && <CommandsModal />}
            {identityEditorProject && <ProjectIdentityModal />}
            {worktreesOpen && <WorktreesModal />}
            {changesTarget && <ChangesModal />}
            {prTarget && <PrModal />}
            <MruOverlay />
            <PipelineBar />
            <Toasts />
            <ConfirmDialog />
            <PromptDialog />
            <TooltipLayer />
            <ContextMenuLayer />
        </div>
    )
}
