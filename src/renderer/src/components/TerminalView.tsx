import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { layerCount } from "../overlayStack"
import { useStore, SHELL } from "../store"
import { shouldLaunch, launchFromChord } from "../launchGuard"
import {
    useSettings,
    sshCommand,
    isUnsafeAgent,
    primaryAgentPreset,
    aiModeAgents,
    canResumePreset,
    SHELL_LABELS,
    type ShellKind,
    type AgentPreset
} from "../settings"
import { firstLeaf, collectLeaves } from "../layout"
import { TermApproveBar } from "./TermApproveBar"
import { tabDotStatus } from "../deck"
import { useKeyStatus } from "../keyStatus"
import { closeWindows, dialogOpen, pageCovered } from "../appWindows"
import { focusRoving, stripKey } from "../roving"
import { sessionIndexOrder, validZoom } from "../paneNav"
import { isRunnable } from "../pipeline"
import { confirm } from "../confirm"
import { busyPanes, runningSentence } from "../closeGuard"
import { tabBadges } from "../tabStrip"
import { contextMenu, useContextMenu, type MenuItem } from "../contextmenu"
import { agentSessionItems } from "../sessionMenu"
import { toast, useToasts } from "../toast"
import { splitBlockedReason, zoomBlockedReason } from "../splitGate"
import { zoomChordStep } from "../zoomKeys"
import { heldPanes, bulkVerb, resumeAll, resumeAllMessage, startAll, startAllMessage } from "../resumeAll"
import { paneRegistry } from "../paneRegistry"
import type { Tab } from "../store"
import { SplitView } from "./SplitView"
import { TermGrid } from "./TermGrid"
import { PaneHead } from "./PaneHead"
import { PromptComposer } from "./PromptComposer"
import { OverviewView } from "./OverviewView"
import { CommandLauncher } from "./CommandLauncher"
import { LaunchOptions, type LaunchExtraItem, type LaunchExtraSection } from "./LaunchOptions"
import { Icon } from "./Icon"
import { useProjectScan, commandFitsProject } from "../runProject"
import { presetIcon } from "../launchIcon"
import { sessionLabel } from "../paneName"
import { useProbe } from "../useProbe"
import { cardMark } from "../probeView"
import { gitBashAvailability, FONT_SIZE_MAX, FONT_SIZE_MIN } from "../termSettings"
import { FIND_LIVE_DEBOUNCE_MS, findStatusText, liveFindQuery, stripWheelDelta } from "../termFind"

// Shell choices offered in the "new terminal" menu (overrides the global default
// for that one terminal). "custom" is configured in Settings → Terminal.
// Order is this menu's own; the names come from SHELL_LABELS so the menu, the
// Settings dropdown and a pane's "Starting …" line cannot disagree.
const SHELL_OPTIONS: { kind: ShellKind; label: string }[] = (
    ["powershell", "cmd", "gitbash", "wsl", "custom"] as const
).map((kind) => ({ kind, label: SHELL_LABELS[kind] }))

/**
 * What Ctrl+Shift+Enter starts.
 *
 * The same `primaryAgentPreset` the launch button renders from, rather than the
 * `agents[0]` this chord used to take: those two diverge the moment a
 * normal-mode command sits first in Settings, and then a button and a keystroke
 * advertised as the same thing start different processes. Nothing configured =
 * nothing happens, which is also when the button is not rendered - the old
 * `?? "claude"` fallback guessed at a command that may not be installed.
 *
 * A function rather than a block inside the keymap: the entries there are
 * single-expression arrows, and `tests/shortcutsWiring.test.ts` scans that
 * object's source to check every chord is documented.
 */
function launchPrimaryAgent(newTab: (agentId: string) => void, repeat: boolean): void {
    // Through the button's double-launch guard, and never on auto-repeat: a held
    // chord used to start a session per repeat window. See launchFromChord.
    launchFromChord(primaryAgentPreset(useSettings.getState().agents)?.id, repeat, newTab)
}

/**
 * Split the active pane, or answer why not. The buttons and the chords both
 * come here, so a chord cannot reach a split the button refuses, and a refused
 * gesture answers with the fix rather than a second copy of the tip. The
 * palette's Split commands come here too, for the same reason.
 */
export function requestSplit(dir: "row" | "col", agentId: string): void {
    const s = useStore.getState()
    const tab = s.activeId ? s.activeTab(s.activeId) : undefined
    const reason = splitBlockedReason(s.termLayout, !!tab)
    if (reason) {
        if (s.termLayout === "grid")
            useToasts.getState().push({
                text: "Splits work in Tabs.",
                actionLabel: "Switch to Tabs",
                onAction: () => useStore.getState().setTermLayout("tabs")
            })
        else toast(reason)
        return
    }
    s.splitActive(dir, agentId)
}

/**
 * Ctrl+Alt+\ - split right with the first AI-mode preset. A split used to be a
 * shell only, so a second agent beside the first was "split, then type
 * claude": no model env, no MCP token, no status tracking, never a deck key.
 *
 * The first AI-MODE preset, not `primaryAgentPreset`, which falls back to a
 * normal-mode command when no agent is configured - a split must never start a
 * dev server and call it an agent. It starts a paid session, so it goes through
 * the launch guard like Ctrl+Shift+Enter (no auto-repeat, no double press).
 */
function splitWithPrimaryAgent(repeat: boolean): void {
    const agent = aiModeAgents(useSettings.getState().agents)[0]
    if (!agent) {
        if (!repeat) toast("No AI agent is set up to split with. Add one in Settings → Startup commands.")
        return
    }
    launchFromChord(agent.id, repeat, (id) => requestSplit("row", id))
}

const NO_PRESETS: never[] = []

/** Ctrl+= / Ctrl+- / Ctrl+0 (step 0 = back to the default size). */
function zoomTerminalFont(step: number): void {
    const s = useSettings.getState()
    const next = step === 0 ? 13 : Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, s.terminal.fontSize + step))
    if (next !== s.terminal.fontSize) s.setTerminal({ fontSize: next })
}

/** Clear the focused pane's screen and scrollback (xterm only). */
function clearActiveTerminal(): void {
    const s = useStore.getState()
    const pane = s.activeId ? s.activePane(s.activeId) : undefined
    const h = pane ? paneRegistry.get(pane) : undefined
    if (!h) return
    h.term.clear()
    h.term.focus()
}

export function TerminalView(): JSX.Element {
    const projects = useStore((s) => s.projects)
    const activeId = useStore((s) => s.activeId)
    const tabsByProject = useStore((s) => s.tabsByProject)
    const activeTabByProject = useStore((s) => s.activeTabByProject)
    const agentOf = useStore((s) => s.agentOf)
    const agentStatus = useStore((s) => s.agentStatus)
    // Stable slices, both of them: the Resume gate below derives from these in
    // the render body. Selecting a filtered/mapped version here would hand
    // zustand a fresh array every render and spin.
    const termAgents = useStore((s) => s.termAgents)
    const closedSessions = useStore((s) => s.closedSessions)
    // Stable slice; the held-pane list is derived from it in the render body.
    const paneHold = useStore((s) => s.paneHold)
    const [resumingAll, setResumingAll] = useState(false)
    const resumingAllRef = useRef(false)
    // Every dot on this screen - tab strip and grid card - reads this one
    // resolver, which carries the `paneHold` subscription that repaints a tab
    // whose process went away (see useKeyStatus).
    const keyStatusOf = useKeyStatus()
    const newTab = useStore((s) => s.newTab)
    const closePaneSilent = useStore((s) => s.closePaneSilent)
    const renameTab = useStore((s) => s.renameTab)
    const setActiveTab = useStore((s) => s.setActiveTab)
    const composerDraft = useStore((s) => (s.activeId ? s.composerDrafts[s.activeId] ?? "" : ""))
    const termLayout = useStore((s) => s.termLayout)
    const setTermLayout = useStore((s) => s.setTermLayout)
    // The two per-project layouts, as a labelled toggle. Overview used to be
    // the third state of a cycling icon; it is now Mission's Live board.
    const LAYOUTS = [
        { id: "tabs", icon: "tabs", label: "Tabs", tip: "One tab at a time, split as you like" },
        { id: "grid", icon: "grid", label: "Grid", tip: "Every pane in this project at once" }
    ] as const
    const focusPane = useStore((s) => s.focusPane)
    const agents = useSettings((s) => s.agents)
    const sshProfiles = useSettings((s) => s.sshProfiles)
    const pipelines = useSettings((s) => s.pipelines)
    const gitBashPath = useSettings((s) => s.terminal.gitBashPath)
    const detectedGitBash = useSettings((s) => s.detectedGitBash)
    const customShellPath = useSettings((s) => s.terminal.customShellPath)
    const runPipeline = useStore((s) => s.runPipeline)

    const [editingId, setEditingId] = useState<string | null>(null)
    const [draft, setDraft] = useState("")
    const [findOpen, setFindOpen] = useState(false)
    // Bumped when the key uncovers a bar that was already open, so it takes
    // focus again: `findOpen` has not changed by then.
    const [findAsk, setFindAsk] = useState(0)
    const [query, setQuery] = useState("")
    // What the last search found: undefined before one ran, else the count and
    // which match is current (-1 when xterm did not say). "No matches" is a
    // result, so it renders; it used to be silence.
    const [findResult, setFindResult] = useState<{ index: number; count: number } | undefined>(undefined)
    const tabsRef = useRef<HTMLDivElement>(null)
    const [overTabId, setOverTabId] = useState<string | null>(null)
    // Which edges of the tab strip hide tabs, and which tabs: the strip scrolls
    // with its scrollbar hidden, so without this it never said it scrolls.
    const [stripOver, setStripOver] = useState<{ left: boolean; right: boolean; hidden: string[] }>({
        left: false,
        right: false,
        hidden: []
    })
    const reorderTabs = useStore((s) => s.reorderTabs)
    const setDraggingTabId = useStore((s) => s.setDraggingTabId)
    const draggingTabId = useStore((s) => s.draggingTabId)
    const composerOpen = useStore((s) => s.composerOpen)
    const setComposerOpen = useStore((s) => s.setComposerOpen)
    // The prompt composer only sends into agent sessions, so there is nothing to
    // resume into without one. This is a necessary but no longer sufficient
    // condition for the launcher bar — see the draft check at its render site.
    const hasAgentSession = useStore((s) => s.agentSessions().length > 0)
    const setWorktreesOpen = useStore((s) => s.setWorktreesOpen)
    const newAgentInWorktree = useStore((s) => s.newAgentInWorktree)
    const [launchOptsOpen, setLaunchOptsOpen] = useState(false)
    const launchCaretRef = useRef<HTMLButtonElement>(null)
    // Probed only while the launch popover is open: the probe starts a shell.
    const probeAgents = useSettings((s) => s.agents)
    const probe = useProbe(launchOptsOpen ? probeAgents : NO_PRESETS)
    const openChanges = useStore((s) => s.openChanges)
    const activePaneId = useStore((s) => (s.activeId ? s.activePaneByProject[s.activeId] : undefined))
    const zoomedPane = useStore((s) => s.zoomedPane)
    const toggleZoomPane = useStore((s) => s.toggleZoomPane)
    const requestClosePane = useStore((s) => s.requestClosePane)
    const termNames = useStore((s) => s.termNames)
    // Holding Alt reveals each tab's jump number, so Alt+N teaches itself
    // instead of living only in the shortcuts sheet.
    const [altHeld, setAltHeld] = useState(false)
    const findInputRef = useRef<HTMLInputElement>(null)
    // Where the find bar sits. Where panes carry headers (a split, the Grid) it
    // goes inside the searched pane, under its header: pinned to the stage's
    // corner it covered the last pane's zoom and close buttons, and looked
    // attached to that pane whichever one was being searched. A lone pane has
    // no header and no host, and keeps the stage's corner.
    const [findHost, setFindHost] = useState<{ el: HTMLElement; top: number } | null>(null)
    // Every render, because the host is a DOM fact (which pane, whether it has
    // a header, how tall that is) that no single dependency list captures; the
    // setter keeps the old object when nothing moved, so this settles at once.
    useLayoutEffect(() => {
        const el =
            findOpen && activePaneId
                ? document.querySelector<HTMLElement>(`[data-find-host="${CSS.escape(activePaneId)}"]`)
                : null
        const head = el?.querySelector<HTMLElement>(".pane-head")
        const next = el && head ? { el, top: head.offsetHeight + 8 } : null
        setFindHost((prev) => (prev?.el === next?.el && prev?.top === next?.top ? prev : next))
    })
    const renderFind = (bar: JSX.Element): JSX.Element => (findHost ? createPortal(bar, findHost.el) : bar)

    const activeProject = projects.find((p) => p.id === activeId)
    // The same scan the topbar's Run button reads: a normal-mode command whose
    // npm script this project does not have is left out of the launch menu
    // (and the empty state's cards), instead of offered beside a Run button
    // that says there is nothing to run.
    const scan = useProjectScan(activeProject?.path)
    // Stable store maps; the per-pane name is derived outside the selectors.
    const termInit = useStore((s) => s.termInit)
    const termCwd = useStore((s) => s.termCwd)
    const termShells = useStore((s) => s.termShells)
    const tabs = activeId ? tabsByProject[activeId] ?? [] : []
    const activeTabId = activeId ? activeTabByProject[activeId] : undefined
    const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]
    // The one-click launch button is the first AI-agent preset; normal-mode
    // startup commands live in the ▾ menu only. Ctrl+Shift+Enter reads the same
    // function, so the button and the chord cannot name one thing and start two.
    const primaryAgent = primaryAgentPreset(agents)
    // Resume runs the preset's continuation flag, which reattaches to whatever
    // the CLI last recorded in this directory - so it is only a real control
    // once a session running that same command has existed here. "Has existed"
    // is read from the panes this project still holds (dead ones included) plus
    // the undo ring; both are plain state slices, derived here in the render
    // body rather than inside a selector.
    const pastAgentIds = tabs
        .flatMap((t) => collectLeaves(t.root))
        .map((id) => termAgents[id] ?? SHELL)
        .concat(
            closedSessions
                .filter((c) => c.isAgent && c.projectId === activeId)
                .map((c) => c.agentId)
        )
    const canResume = canResumePreset(primaryAgent, agents, pastAgentIds)
    // Restored agent panes still waiting for a resume decision. Resume all is
    // offered from two: with one, that pane's own card is already one click.
    const held = heldPanes(tabs, paneHold, termAgents)
    const heldVerb = bulkVerb(held, termAgents, (id) => agents.find((a) => a.id === id))

    // THE launch popover (LaunchOptions), opened by the caret beside "+ <agent>"
    // or, with no agent preset, by a button of its own. It replaced a second
    // menu of agents, shells and SSH hosts that sat beside that caret with its
    // own rules. Built only while open: the extras read the probe and scan.
    const launchAgents = ((): AgentPreset[] => {
        const ai = aiModeAgents(agents)
        return primaryAgent && ai.includes(primaryAgent) ? [primaryAgent, ...ai.filter((a) => a !== primaryAgent)] : ai
    })()
    const offPath = (a: AgentPreset): boolean => cardMark(a, probe.report) === "not-on-path"
    const launchExtras = (): LaunchExtraSection[] => {
        if (!activeProject) return []
        const commands = agents
            .filter((a) => a.runMode === "normal" && commandFitsProject(a.command, scan))
            .map((a): LaunchExtraItem => {
                const icon = presetIcon(a.icon, a.runMode)
                return {
                    key: a.id,
                    label: a.name,
                    lead: (
                        <span className="agent-menu-icon" aria-hidden="true">
                            {icon ? <Icon name={icon} size={13} /> : a.icon}
                        </span>
                    ),
                    tag: offPath(a) ? "NOT ON PATH" : undefined,
                    unsafe: isUnsafeAgent(a.command),
                    tip: isUnsafeAgent(a.command)
                        ? "Skips permission prompts - can edit and run anything here without asking"
                        : undefined,
                    // A plain shell that runs the command, not an agent session.
                    onSelect: () => newTab(SHELL, a.command || undefined, a.name)
                }
            })
        const ssh = sshProfiles.map(
            (p): LaunchExtraItem => ({
                key: p.id,
                label: p.label,
                lead: <span className="agent-badge">SSH</span>,
                onSelect: () => newTab(SHELL, sshCommand(p), p.label)
            })
        )
        const shells = SHELL_OPTIONS.map((opt): LaunchExtraItem => {
            // A shell that cannot start here is shown, off, with why - not
            // offered and left to fail in the pane (TERMINAL-3/17).
            const why =
                opt.kind === "gitbash"
                    ? (() => {
                          const av = gitBashAvailability(gitBashPath, detectedGitBash)
                          return av.ok ? null : av.why
                      })()
                    : opt.kind === "custom" && !customShellPath.trim()
                      ? "No custom shell path set - add one in Settings → Terminal"
                      : null
            return {
                key: opt.kind,
                label: opt.label,
                disabled: !!why,
                tip: why ?? undefined,
                onSelect: () => {
                    if (why) useSettings.getState().openSettings("terminal")
                    else newTab(SHELL, undefined, opt.label, undefined, opt.kind)
                }
            }
        })
        const runnable = pipelines.filter(isRunnable).map(
            (p): LaunchExtraItem => ({
                key: p.id,
                label: p.name,
                lead: <span className="agent-badge">⇥</span>,
                tip: `Run the "${p.name}" pipeline`,
                onSelect: () => runPipeline(p.id)
            })
        )
        return [
            { title: "COMMANDS", items: commands },
            { title: "SSH", items: ssh },
            { title: "SHELLS", items: shells },
            { title: "PIPELINES", items: runnable }
        ]
    }
    const launchPopover = launchOptsOpen && activeProject && (
        <LaunchOptions
            anchor={launchCaretRef.current}
            agents={launchAgents}
            allowWorktree
            cwd={activeProject.path}
            extras={launchExtras()}
            offPath={offPath}
            onResume={(agentId) => {
                const a = agents.find((x) => x.id === agentId)
                if (a?.resumeArgs) newTab(a.id, `${a.command} ${a.resumeArgs}`)
            }}
            onLaunch={(agentId, opts) => {
                if (!shouldLaunch(agentId)) return
                if (opts.worktree) void newAgentInWorktree(agentId, opts.branch, opts.model)
                else newTab(agentId, undefined, undefined, undefined, undefined, { model: opts.model })
            }}
            onClose={() => setLaunchOptsOpen(false)}
        />
    )
    const runResumeAll = async (): Promise<void> => {
        // A ref, not the state: a double click lands before React re-renders
        // with resumingAll=true, so the state alone let it run twice.
        if (!activeId || resumingAllRef.current) return
        resumingAllRef.current = true
        setResumingAll(true)
        try {
            // "Start all" is offered only when no held agent can resume, so it
            // starts each one fresh; resuming would hold every one of them.
            toast(
                heldVerb === "Start"
                    ? startAllMessage(await startAll(activeId))
                    : resumeAllMessage(await resumeAll(activeId))
            )
        } finally {
            resumingAllRef.current = false
            setResumingAll(false)
        }
    }

    const runFind = (forward: boolean, incremental = false): void => {
        const s = useStore.getState()
        if (!activeId) return
        const paneId = s.activePane(activeId) ?? (activeTab ? firstLeaf(activeTab.root) : undefined)
        if (!paneId || !query) return
        const handle = paneRegistry.get(paneId)
        if (!handle) return
        // Decorations are what make xterm report "n of m" (onDidChangeResults
        // fires only with them) and draw every match, not just a selection.
        // Colours come from the live tokens, so all six skins get theirs.
        const css = getComputedStyle(document.documentElement)
        const accent = css.getPropertyValue("--accent").trim() || undefined
        const decorations = accent
            ? {
                  matchBorder: accent,
                  matchOverviewRuler: accent,
                  activeMatchBackground: accent,
                  activeMatchColorOverviewRuler: accent
              }
            : undefined
        if (!handle.findSub) {
            handle.findSub = handle.search.onDidChangeResults((r) =>
                setFindResult({ index: r.resultIndex, count: r.resultCount })
            )
        }
        // Incremental keeps the current match while the query grows, so typing
        // does not hop to the next hit on every key.
        const found = forward
            ? handle.search.findNext(query, { decorations, incremental })
            : handle.search.findPrevious(query, { decorations })
        if (!found) setFindResult({ index: -1, count: 0 })
    }

    useEffect(() => {
        const handler = (e: KeyboardEvent): void => {
            const s = useStore.getState()
            if (s.view !== "terminal" || !s.activeId) return
            // The find bar is not a layer: anything that is one takes Escape first.
            if (findOpen && e.key === "Escape" && layerCount() === 0) {
                setFindOpen(false)
                return
            }
            // Terminal font zoom: Ctrl+= / Ctrl+- / Ctrl+0, the browser and
            // Windows Terminal chords. Clamped to the Settings bounds.
            // Same matcher as the interface zoom (zoomKeys.ts), so "+" layouts work here too.
            const fontStep = e.ctrlKey ? zoomChordStep(e) : null
            if (fontStep !== null) {
                e.preventDefault()
                e.stopImmediatePropagation()
                zoomTerminalFont(fontStep)
                return
            }
            // Matched on the physical key: with Ctrl+Alt held, `e.key` is
            // whatever the layout's AltGr level puts there. AltGr itself
            // arrives as Ctrl+Alt on Windows, so it is excluded: on de-CH/fr-CH
            // AltGr on this key types `}`, and taking it would swallow the
            // character and start a paid split (review S2).
            if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === "Backslash" && !e.getModifierState("AltGraph")) {
                e.preventDefault()
                e.stopImmediatePropagation()
                if (!pageCovered()) splitWithPrimaryAgent(e.repeat)
                return
            }
            if (!(e.ctrlKey && e.shiftKey)) return
            const map: Record<string, () => void> = {
                KeyT: () => s.newTab(SHELL),
                Enter: () => launchPrimaryAgent(s.newTab, e.repeat),
                KeyW: () => s.closeActivePane(),
                Backslash: () => requestSplit("row", SHELL),
                Minus: () => requestSplit("col", SHELL),
                BracketRight: () => s.cycleTab(1),
                BracketLeft: () => s.cycleTab(-1),
                KeyF: () => {
                    if (e.repeat) return
                    // The bar sits in the page, under any of these windows.
                    const covered = closeWindows()
                    setFindOpen((v) => covered || !v)
                    if (covered) setFindAsk((n) => n + 1)
                }
                // Ctrl+Shift+I (composer) lives in App.tsx instead: this handler
                // early-returns outside Terminal view, which made the chord dead
                // everywhere else even though the launcher, shortcuts overlay and
                // palette all advertise it unconditionally.
            }
            const action = map[e.code]
            if (action) {
                e.preventDefault()
                // stopImmediatePropagation: App.tsx also listens on window in the
                // capture phase; stopPropagation() would not stop that sibling
                // listener, so chords like Ctrl+Shift+F would fire twice.
                e.stopImmediatePropagation()
                // Behind a window these would close, start or switch a session
                // nobody can see, so the key is taken but does nothing. Find
                // replaces the windows it knows; any other dialog blocks it.
                const covered = e.code === "KeyF" ? dialogOpen() : pageCovered()
                if (!covered) action()
            }
        }
        window.addEventListener("keydown", handler, true)
        return () => window.removeEventListener("keydown", handler, true)
    }, [findOpen])

    // Find as you type: the count used to appear only after Enter, so the bar
    // gave no answer while the question was being asked (audit2 bug E).
    // Debounced so a fast typist searches once, not once per key; until it
    // runs the count stays absent ("not asked yet") rather than stale.
    useEffect(() => {
        if (!findOpen || !liveFindQuery(query)) return
        const t = setTimeout(() => runFind(true, true), FIND_LIVE_DEBOUNCE_MS)
        return () => clearTimeout(t)
        // runFind is this render's, which already reads this query.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query, findOpen])

    // Moving the bar into another pane remounts its input, which drops focus to
    // <body>: Ctrl+F in a split focused the in-place input, then the portal
    // replaced it and typing went nowhere. Take focus back only when it fell to
    // <body>, so clicking into another pane's terminal keeps the terminal's.
    useEffect(() => {
        if (!findOpen) return
        const a = document.activeElement
        if (!a || a === document.body) findInputRef.current?.focus()
    }, [findOpen, findHost?.el])

    useEffect(() => {
        if (findOpen) findInputRef.current?.focus()
        // Closing find clears its highlights in every pane, and the count.
        if (!findOpen) {
            setFindResult(undefined)
            for (const h of paneRegistry.values()) h.search.clearDecorations()
        }
    }, [findOpen, findAsk])

    // Keep the active tab on screen: Ctrl+Shift+T nine times used to leave the
    // new tab 750px past the strip's edge with scrollLeft still 0 (TERMINAL-8).
    const activeTabKey = activeId ? activeTabByProject[activeId] : undefined
    useEffect(() => {
        const el = tabsRef.current?.querySelector<HTMLElement>(".term-tab.active")
        el?.scrollIntoView({ block: "nearest", inline: "nearest" })
    }, [activeTabKey, tabsByProject, activeId])

    // Measure what the strip hides, on scroll, resize and any tab change.
    useEffect(() => {
        const strip = tabsRef.current
        if (!strip) return
        const measure = (): void => {
            const box = strip.getBoundingClientRect()
            const hidden: string[] = []
            for (const el of strip.querySelectorAll<HTMLElement>(".term-tab[data-tab-id]")) {
                const r = el.getBoundingClientRect()
                if (r.left < box.left - 1 || r.right > box.right + 1) hidden.push(el.dataset.tabId!)
            }
            const left = strip.scrollLeft > 1
            const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
            setStripOver((p) =>
                p.left === left && p.right === right && p.hidden.join() === hidden.join() ? p : { left, right, hidden }
            )
        }
        measure()
        strip.addEventListener("scroll", measure, { passive: true })
        const ro = new ResizeObserver(measure)
        ro.observe(strip)
        return () => {
            strip.removeEventListener("scroll", measure)
            ro.disconnect()
        }
    }, [tabsByProject, activeId])

    // Alt down/up only - blur clears it too, or the numbers would stay up after
    // an Alt+Tab away from the window.
    useEffect(() => {
        const down = (e: KeyboardEvent): void => {
            if (e.key === "Alt" && !e.ctrlKey) setAltHeld(true)
        }
        const up = (e: KeyboardEvent): void => {
            if (e.key === "Alt") setAltHeld(false)
        }
        const clear = (): void => setAltHeld(false)
        window.addEventListener("keydown", down)
        window.addEventListener("keyup", up)
        window.addEventListener("blur", clear)
        return () => {
            window.removeEventListener("keydown", down)
            window.removeEventListener("keyup", up)
            window.removeEventListener("blur", clear)
        }
    }, [])

    if (!activeProject) {
        // An empty workspace never reaches here: App routes all eight views to
        // <NoProjects/> while there are no projects. This is the narrow case of
        // a workspace that HAS projects with none of them active, where the
        // switcher is the entire answer - so it says that once, and teaches
        // nothing else (F1 already lists every shortcut).
        return (
            <div className="empty-state">
                <p className="muted">No project is open. Press Ctrl+K to pick one.</p>
            </div>
        )
    }

    const commitRename = (): void => {
        if (editingId) renameTab(activeProject.id, editingId, draft.trim())
        setEditingId(null)
    }

    // Close a whole tab. One session closes straight away and offers Undo, which
    // is a better answer than a dialog: nothing to read, and it survives the
    // mis-click. Several panes still ask first, because undo restores ONE
    // session and an Undo that quietly brought back one of three would lie.
    //
    // Either way, a shell still running something (a dev server, a build) is
    // named first: Undo brings back the shell, never the process.
    const closeTab = async (tab: Tab): Promise<void> => {
        const panes = [...new Set(collectLeaves(tab.root))]
        if (panes.length === 1) {
            await requestClosePane(panes[0])
            return
        }
        const labelOf = (id: string): string => useStore.getState().paneLabel(id)
        const running = runningSentence(await busyPanes(panes), labelOf)
        const ok = await confirm({
            title: "Close tab",
            message: `Close "${tab.name}" and its ${panes.length} panes?${running ? ` ${running}` : ""}`,
            confirmLabel: "Close",
            danger: true
        })
        if (!ok) return
        panes.forEach(closePaneSilent)
    }

    /** Close several tabs behind ONE question (Close others / Close to the right). */
    const closeTabs = async (list: Tab[]): Promise<void> => {
        if (list.length === 0) return
        if (list.length === 1) return closeTab(list[0])
        const panes = [...new Set(list.flatMap((t) => collectLeaves(t.root)))]
        const labelOf = (id: string): string => useStore.getState().paneLabel(id)
        const running = runningSentence(await busyPanes(panes), labelOf)
        const ok = await confirm({
            title: "Close tabs",
            message: `Close ${list.length} tabs (${panes.length} ${panes.length === 1 ? "pane" : "panes"})?${running ? ` ${running}` : ""}`,
            confirmLabel: "Close",
            danger: true
        })
        if (!ok) return
        panes.forEach(closePaneSilent)
    }

    /** A tab's right-click menu: the deck key's verbs when it holds one agent, plus the tab's own. */
    const tabMenu = (tab: Tab): MenuItem[] => {
        const leaves = collectLeaves(tab.root)
        const session =
            leaves.length === 1 ? useStore.getState().agentSessions().find((s) => s.termId === leaves[0]) : undefined
        const at = tabs.findIndex((t) => t.id === tab.id)
        const others = tabs.filter((t) => t.id !== tab.id)
        const right = tabs.slice(at + 1)
        return [
            {
                label: "Rename",
                onClick: () => {
                    setEditingId(tab.id)
                    setDraft(tab.name)
                }
            },
            {
                label: "Split right",
                onClick: () => {
                    setActiveTab(activeProject!.id, tab.id)
                    requestSplit("row", SHELL)
                }
            },
            {
                label: "Split down",
                onClick: () => {
                    setActiveTab(activeProject!.id, tab.id)
                    requestSplit("col", SHELL)
                }
            },
            ...(session ? [{ separator: true } as MenuItem, ...agentSessionItems(session)] : []),
            { separator: true },
            { label: "Close others", disabled: others.length === 0, onClick: () => void closeTabs(others) },
            { label: "Close to the right", disabled: right.length === 0, onClick: () => void closeTabs(right) },
            { label: "Close", danger: true, onClick: () => void closeTab(tab) }
        ]
    }

    // The Alt+1..9 order, and the zoom that survives the current stage.
    const indexOrder = sessionIndexOrder(tabs)
    const effectiveZoom = validZoom(
        zoomedPane,
        termLayout,
        activeTab ? collectLeaves(activeTab.root) : []
    )

    // Why splitting / zooming is off right now, or null. Read by the buttons'
    // tips and, through requestSplit, by the chords.
    const splitReason = splitBlockedReason(termLayout, !!activeTab)
    const zoomReason = zoomBlockedReason(termLayout, activeTab ? collectLeaves(activeTab.root).length : 0)

    // All terminals across the project's tabs - used by the Grid layout.
    // Named per pane, not per tab: a split tab's panes are separate cards here,
    // and they used to share one header ("shell 1" twice). sessionLabel is the
    // same name the deck, the palette and the Live board show.
    const allPanes = tabs.flatMap((tab) => {
        const leaves = collectLeaves(tab.root)
        return leaves.map((termId) => {
            const name = activeProject
                ? sessionLabel(
                      termId,
                      { name: tab.name, leaves },
                      activeProject.path,
                      { termNames, termAgents, termInit, termCwd, termShells },
                      {
                          agent: (id) => agents.find((a) => a.id === id)?.name,
                          shell: (kind) => SHELL_LABELS[kind as ShellKind]
                      },
                      SHELL
                  )
                : tab.name
            return { termId, tabName: name, tabId: tab.id }
        })
    })
    const paneNames: Record<string, string> = Object.fromEntries(allPanes.map((p) => [p.termId, p.tabName]))

    return (
        <div className={"terminal-view" + (termLayout === "overview" ? " overview-mode" : "")}>
            <div className="term-tabbar">
                <div
                    className={
                        "term-tabs" + (stripOver.left ? " fade-left" : "") + (stripOver.right ? " fade-right" : "")
                    }
                    role="tablist"
                    aria-label="Terminal tabs"
                    ref={tabsRef}
                    // A roving tabindex: the strip is ONE Tab stop (the active
                    // tab), and the arrows move within it, as `role="tab"`
                    // promises. Delete closes the focused tab; the close
                    // buttons are out of the Tab order, since Delete and the
                    // context menu cover them. Focus moves without switching -
                    // Enter or Space on the tab switches.
                    onKeyDown={(e) => {
                        if (e.target instanceof HTMLInputElement) return
                        const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button[role="tab"]')]
                        const move = stripKey(e.key, items.indexOf(e.target as HTMLElement), items.length)
                        if (!move) return
                        e.preventDefault()
                        if (move.kind === "focus") return focusRoving(items, move.index)
                        const id = items[move.index].closest<HTMLElement>("[data-tab-id]")?.dataset.tabId
                        const tab = tabs.find((t) => t.id === id)
                        if (tab) void closeTab(tab)
                    }}
                    // A vertical wheel scrolls the strip sideways; it has no
                    // vertical scroll of its own to lose.
                    onWheel={(e) => {
                        const dx = stripWheelDelta(e.deltaX, e.deltaY)
                        if (dx) e.currentTarget.scrollLeft += dx
                    }}
                >
                    {tabs.map((tab) => {
                        const isActive = tab.id === activeTab?.id
                        // Where this tab's first pane sits in the Alt+N order. A
                        // tab past the ninth shows nothing rather than a number
                        // that would jump somewhere else.
                        const jumpIndex = indexOrder.indexOf(firstLeaf(tab.root)) + 1
                        const agentLeaves = collectLeaves(tab.root).filter(
                            (id) => agentOf(id) !== SHELL
                        )
                        // Each pane through `deckKeyStatus` before the tab
                        // reduces them: `agentStatus` is what the agent last
                        // DID and survives the process that did it, so a tab
                        // full of restored panes used to wear `status-idle` -
                        // the resting form of a live agent - beside a deck key
                        // that had already learned to say otherwise.
                        const paneStatuses = agentLeaves.map((id) =>
                            keyStatusOf({ termId: id, status: agentStatus[id] ?? "idle" })
                        )
                        // null = no agent panes in this tab, i.e. a shell tab.
                        const tabStatus = tabDotStatus(paneStatuses)
                        // A shell tab whose every pane has no process (exited,
                        // or refused to start) takes the same flat "not
                        // running" form as an agent's - never the live dot.
                        const shellDead =
                            !tabStatus &&
                            collectLeaves(tab.root).every(
                                (id) => keyStatusOf({ termId: id, status: "idle" }) === "not-running"
                            )
                        return (
                            <div
                                key={tab.id}
                                data-tab-id={tab.id}
                                className={
                                    "term-tab" +
                                    (isActive ? " active" : "") +
                                    (overTabId === tab.id ? " tab-over" : "") +
                                    (draggingTabId === tab.id ? " tab-dragging" : "")
                                }
                                onClick={() => setActiveTab(activeProject.id, tab.id)}
                                // Middle-click closes, as it does on the Overview
                                // rail. preventDefault on mousedown stops the
                                // browser's autoscroll cursor appearing first.
                                onMouseDown={(e) => {
                                    if (e.button === 1) e.preventDefault()
                                }}
                                onAuxClick={(e) => {
                                    if (e.button === 1) {
                                        e.stopPropagation()
                                        void closeTab(tab)
                                    }
                                }}
                                onDoubleClick={() => {
                                    setEditingId(tab.id)
                                    setDraft(tab.name)
                                }}
                                data-tip="Drag to reorder, or onto a pane to split. Double-click to rename."
                                onContextMenu={(e) => contextMenu(e, tabMenu(tab))}
                                draggable={editingId !== tab.id}
                                onDragStart={(e) => {
                                    setDraggingTabId(tab.id)
                                    e.dataTransfer.effectAllowed = "move"
                                    e.dataTransfer.setData("text/devdeck-tab", tab.id)
                                }}
                                onDragEnd={() => {
                                    setDraggingTabId(null)
                                    setOverTabId(null)
                                }}
                                onDragOver={(e) => {
                                    if (draggingTabId && draggingTabId !== tab.id) {
                                        e.preventDefault()
                                        setOverTabId(tab.id)
                                    }
                                }}
                                onDragLeave={() => setOverTabId((o) => (o === tab.id ? null : o))}
                                onDrop={(e) => {
                                    if (draggingTabId && draggingTabId !== tab.id) {
                                        e.preventDefault()
                                        reorderTabs(activeProject.id, draggingTabId, tab.id)
                                    }
                                    setOverTabId(null)
                                }}
                            >
                                {altHeld && jumpIndex >= 1 && jumpIndex <= 9 && (
                                    <span className="tab-index">{jumpIndex}</span>
                                )}
                                <span
                                    className={
                                        "tab-dot " +
                                        (tabStatus
                                            ? "claude status-" + tabStatus
                                            : "shell" + (shellDead ? " status-not-running" : ""))
                                    }
                                />
                                {editingId === tab.id ? (
                                    <input
                                        className="tab-rename"
                                        autoFocus
                                        // The old name selected, so typing replaces it.
                                        onFocus={(e) => e.currentTarget.select()}
                                        value={draft}
                                        onChange={(e) => setDraft(e.target.value)}
                                        onBlur={commitRename}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") commitRename()
                                            if (e.key === "Escape") setEditingId(null)
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                    />
                                ) : (
                                    // Real button = keyboard focus + activation; its
                                    // click bubbles to the container's select handler.
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={isActive}
                                        tabIndex={isActive ? 0 : -1}
                                        className="term-tab-hit"
                                    >
                                        <span className="tab-title">{tab.name}</span>
                                        {tabBadges(
                                            tab.name,
                                            agentLeaves
                                                .map((id) => agents.find((a) => a.id === agentOf(id)))
                                                .filter((a): a is AgentPreset => !!a)
                                        ).map((b) => (
                                            <span key={b} className="agent-badge sm tab-badge">
                                                {b}
                                            </span>
                                        ))}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="tab-close"
                                    aria-label={`Close ${tab.name}`}
                                    tabIndex={-1}
                                    data-tip="Close"
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        closeTab(tab)
                                    }}
                                >
                                    ×
                                </button>
                            </div>
                        )
                    })}
                </div>
                {stripOver.hidden.length > 0 && (
                    <button
                        type="button"
                        className="icon-action term-tabs-more"
                        aria-label={`${stripOver.hidden.length} more ${stripOver.hidden.length === 1 ? "tab" : "tabs"}`}
                        aria-haspopup="menu"
                        data-tip="Tabs out of view"
                        onClick={(e) =>
                            contextMenu(
                                e,
                                tabs
                                    .filter((t) => stripOver.hidden.includes(t.id))
                                    .map((t) => ({
                                        label: t.name,
                                        onClick: () => activeProject && setActiveTab(activeProject.id, t.id)
                                    }))
                            )
                        }
                    >
                        <span className="term-tabs-more-n">+{stripOver.hidden.length}</span>
                        <Icon name="chevronDown" size={11} />
                    </button>
                )}
                <div className="term-actions">
                    {/* One label for one act: the launcher's own button says
                        "New terminal" too, and the two are visible within a
                        second of each other. */}
                    <button
                        onClick={() => {
                            if (shouldLaunch(SHELL)) newTab(SHELL)
                        }}
                        data-tip="New terminal (Ctrl+Shift+T)"
                        aria-label="New terminal"
                    >
                        {/* The label folds to the icon when the tab bar is
                            narrow (.term-act-label), so the tabs keep room. */}
                        <Icon name="plus" size={12} className="term-act-icon" />
                        <span className="term-act-label">New terminal</span>
                    </button>
                    {primaryAgent && (
                        <span className="term-launch">
                            <button
                                // Ghost, not `accent`. The accent FILL is the
                                // frame's one primary act, and a Terminal frame
                                // is not waiting on you to start another agent -
                                // it was spending the loudest thing in the app on
                                // a control that is always available and never
                                // urgent. The empty state's launcher cards still
                                // offer the same act at full width.
                                className="term-launch-new"
                                // The money case: a double-click here started two
                                // paid CLI processes. See launchGuard.
                                onClick={() => {
                                    if (shouldLaunch(primaryAgent.id)) newTab(primaryAgent.id)
                                }}
                                data-tip={`New ${primaryAgent.name} session (Ctrl+Shift+Enter)`}
                            >
                                + {primaryAgent.name}
                            </button>
                            {/* Split button: the body above launches instantly, this
                                caret opens options for one launch. Deliberately not a
                                dialog in front of the click — that action is bound to
                                Ctrl+Shift+Enter and should stay one keystroke. */}
                            <button
                                ref={launchCaretRef}
                                className="term-launch-caret"
                                aria-label={`${primaryAgent.name} launch options, shells and SSH hosts`}
                                aria-expanded={launchOptsOpen}
                                data-tip="Launch options - another agent, a model, a worktree; or a shell, command or SSH host"
                                onClick={() => setLaunchOptsOpen((v) => !v)}
                            >
                                <Icon name="chevronDown" size={11} />
                            </button>
                            {launchOptsOpen && launchPopover}
                            {/* Secondary, and absent until there is something to
                                resume. It used to be accent-outlined beside the
                                accent-filled launch button - two accents side by
                                side, so neither said "act here" - and it was
                                offered on a project that had never run an agent,
                                where it could only fail in the CLI's words. */}
                            {held.length >= 2 && (
                                <button
                                    onClick={() => void runResumeAll()}
                                    aria-disabled={resumingAll ? true : undefined}
                                    aria-label={`${heldVerb} all`}
                                    data-tip={
                                        resumingAll
                                            ? `${heldVerb === "Resume" ? "Resuming" : "Starting"}…`
                                            : heldVerb === "Resume"
                                              ? `Resume the ${held.length} restored sessions at once. Any DevDeck ` +
                                                "can't match to one conversation keeps its card so you can pick."
                                              : `Start the ${held.length} restored sessions at once. Their agents ` +
                                                "have no resume command, so each starts a new conversation."
                                    }
                                >
                                    <Icon name="restart" size={12} />{" "}
                                    <span className="term-act-label">{heldVerb} all</span>
                                </button>
                            )}
                            {/* Hidden while Resume all is offered: two Resume
                                buttons side by side, and `--continue` would pick the
                                newest conversation here, likely a held pane's own. */}
                            {canResume && held.length < 2 && (
                                <button
                                    onClick={() =>
                                        newTab(
                                            primaryAgent.id,
                                            `${primaryAgent.command} ${primaryAgent.resumeArgs}`
                                        )
                                    }
                                    aria-label={`Resume ${primaryAgent.name}`}
                                    data-tip={`Resume ${primaryAgent.name} — continues your last session (${primaryAgent.command} ${primaryAgent.resumeArgs})`}
                                >
                                    <Icon name="restart" size={12} />{" "}
                                    <span className="term-act-label">Resume</span>
                                </button>
                            )}
                        </span>
                    )}
                    {/* With no agent preset there is no "+ <agent>" split
                        button to hang the caret on, so the same popover opens
                        from a button of its own. */}
                    {!primaryAgent && (
                        <span className="term-launch">
                            <button
                                ref={launchCaretRef}
                                className="icon-action term-shell-menu"
                                onClick={() => setLaunchOptsOpen((v) => !v)}
                                aria-label="New terminal with a command, shell or SSH host"
                                aria-expanded={launchOptsOpen}
                                data-tip="Commands, shells & SSH hosts"
                            >
                                <Icon name="terminal" size={13} />
                                <Icon name="chevronDown" size={11} />
                            </button>
                            {launchOptsOpen && launchPopover}
                        </span>
                    )}
                    <span className="action-sep" />
                    <div className="ov-seg" role="group" aria-label="Terminal layout">
                        {LAYOUTS.map((l) => (
                            <button
                                key={l.id}
                                className={termLayout === l.id ? "on" : ""}
                                aria-pressed={termLayout === l.id}
                                onClick={() => setTermLayout(l.id)}
                                data-tip={l.tip}
                                aria-label={l.label}
                            >
                                <Icon name={l.icon} size={13} />{" "}
                                <span className="term-act-label">{l.label}</span>
                            </button>
                        ))}
                    </div>
                    <span className="action-sep" />
                    {/* aria-disabled, not disabled: an off split still has to
                        say why on hover and on focus (DESIGN.md, Disabled
                        controls). Both directions read the one predicate the
                        chords read, through requestSplit. */}
                    <button
                        className="icon-action"
                        onClick={() => requestSplit("row", SHELL)}
                        aria-label="Split right"
                        aria-disabled={splitReason ? true : undefined}
                        data-tip={splitReason ?? "Split right (Ctrl+Shift+\\)"}
                    >
                        <Icon name="splitH" />
                    </button>
                    {/* Split with something other than a shell. The shared
                        context menu (role=menu, arrow keys) anchored under the
                        caret; the agents are the AI-mode presets, each started
                        as a tracked session like any other launch. */}
                    <button
                        className="icon-action split-caret"
                        aria-label="Split right with an agent"
                        aria-haspopup="menu"
                        aria-disabled={splitReason ? true : undefined}
                        data-tip={splitReason ?? "Split right with an agent…"}
                        onClick={(e) => {
                            if (splitReason) return requestSplit("row", SHELL)
                            const r = e.currentTarget.getBoundingClientRect()
                            const ai = aiModeAgents(agents)
                            useContextMenu.getState().show(r.left, r.bottom + 4, [
                                ...ai.map((a, i) => ({
                                    // The same marker the launch menu carries for a
                                    // preset that skips permission prompts - in
                                    // words, since a context-menu row has no stripe
                                    // and `danger` reads as "destructive" there.
                                    label:
                                        `Split right: ${a.name}` +
                                        (isUnsafeAgent(a.command) && !/permission/i.test(a.name)
                                            ? " - skips permission prompts"
                                            : "") +
                                        (i === 0 ? " (Ctrl+Alt+\\)" : ""),
                                    onClick: () => {
                                        if (shouldLaunch(a.id)) requestSplit("row", a.id)
                                    }
                                })),
                                ...(ai.length ? [] : [{ label: "No AI agents set up (Settings → Startup commands)", disabled: true }]),
                                { separator: true },
                                { label: "Split right: shell (Ctrl+Shift+\\)", onClick: () => requestSplit("row", SHELL) }
                            ])
                        }}
                    >
                        <Icon name="chevronDown" size={11} />
                    </button>
                    <button
                        className="icon-action"
                        onClick={() => requestSplit("col", SHELL)}
                        aria-label="Split down"
                        aria-disabled={splitReason ? true : undefined}
                        data-tip={splitReason ?? "Split down (Ctrl+Shift+-)"}
                    >
                        <Icon name="splitV" />
                    </button>
                    <button
                        className={"icon-action" + (effectiveZoom ? " on" : "")}
                        onClick={() => {
                            if (zoomReason) toast(zoomReason)
                            else toggleZoomPane()
                        }}
                        aria-label={effectiveZoom ? "Back to the split" : "Zoom this pane"}
                        aria-disabled={zoomReason ? true : undefined}
                        data-tip={
                            zoomReason ??
                            (effectiveZoom
                                ? "Back to the split (Ctrl+Shift+Z)"
                                : "Zoom this pane (Ctrl+Shift+Z)")
                        }
                    >
                        <Icon name={effectiveZoom ? "collapse" : "expand"} />
                    </button>
                    <button
                        className="icon-action"
                        onClick={() => setFindOpen((v) => !v)}
                        aria-label="Find in terminal (Ctrl+Shift+F)"
                        data-tip="Find in terminal (Ctrl+Shift+F)"
                    >
                        <Icon name="search" />
                    </button>
                    <span className="action-sep" />
                    {/* The shared context menu, anchored under the button: it is
                        already a role=menu with arrow keys, Enter and Escape,
                        which the hand-built span list this replaced was not. */}
                    <button
                        className="icon-action"
                        aria-label="More - worktrees, review changes"
                        aria-haspopup="menu"
                        onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect()
                            useContextMenu.getState().show(r.left, r.bottom + 4, [
                                {
                                    // Clears the active pane's screen and
                                    // scrollback in xterm only; the shell is
                                    // not sent anything (TERMINAL-20).
                                    label: "Clear terminal",
                                    onClick: () => clearActiveTerminal()
                                },
                                { separator: true },
                                { label: "Worktrees", onClick: () => setWorktreesOpen(true) },
                                {
                                    label: "Diff",
                                    onClick: () => openChanges(activeProject.path, activeProject.name)
                                }
                            ])
                        }}
                        data-tip="More - worktrees, review changes"
                    >
                        <Icon name="more" />
                    </button>
                </div>
            </div>

            <div
                className="term-stage"
                // Ctrl+wheel zooms terminal text. Capture phase: xterm's own
                // wheel handling would otherwise scroll and stop it.
                onWheelCapture={(e) => {
                    if (e.ctrlKey && e.deltaY) zoomTerminalFont(e.deltaY < 0 ? 1 : -1)
                }}
            >
                {/* The asking pane's answer, where you are looking at it, laid
                    over the stage so the pty is never resized for it. Not in
                    Grid (each card's head) or the Live board, which carry their own. */}
                {termLayout !== "overview" && termLayout !== "grid" && activeTab && (
                    <TermApproveBar root={activeTab.root} zoomedPane={effectiveZoom} />
                )}
                {findOpen && renderFind(
                    <div className="find-bar" style={findHost ? { top: findHost.top } : undefined}>
                        <input
                            ref={findInputRef}
                            placeholder="Find in terminal…"
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value)
                                setFindResult(undefined)
                                // An emptied box shows nothing found, so it
                                // highlights nothing either.
                                if (!liveFindQuery(e.target.value))
                                    for (const h of paneRegistry.values()) h.search.clearDecorations()
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") runFind(!e.shiftKey)
                                if (e.key === "Escape") setFindOpen(false)
                            }}
                        />
                        {findResult && (
                            <span
                                className={"find-count" + (findResult.count === 0 ? " none" : "")}
                                role="status"
                            >
                                {findStatusText(findResult)}
                            </span>
                        )}
                        <button onClick={() => runFind(false)} aria-label="Previous" data-tip="Previous">
                            ↑
                        </button>
                        <button onClick={() => runFind(true)} aria-label="Next" data-tip="Next">
                            ↓
                        </button>
                        <button onClick={() => setFindOpen(false)} aria-label="Close" data-tip="Close">
                            ×
                        </button>
                    </div>
                )}
                <div className={"stage-body" + (effectiveZoom ? " zooming" : "")}>
                    {termLayout === "overview" ? (
                        <OverviewView />
                    ) : tabs.length === 0 || !activeTab ? (
                        <CommandLauncher projectName={activeProject.name} scan={scan} />
                    ) : termLayout === "grid" ? (
                        <TermGrid count={allPanes.length}>
                            {allPanes.map(({ termId, tabName, tabId }) => {
                                // The card's header (PaneHead) derives its own
                                // status dot, one pane at a time.
                                return (
                                    <div key={termId} className="grid-card" data-find-host={termId}>
                                        <PaneHead
                                            termId={termId}
                                            name={tabName}
                                            onFocus={() => focusPane(activeProject.id, termId)}
                                            onOpen={() => {
                                                setActiveTab(activeProject.id, tabId)
                                                focusPane(activeProject.id, termId)
                                                setTermLayout("tabs")
                                            }}
                                        />
                                        <div className="grid-card-body">
                                            <SplitView
                                                node={{ kind: "leaf", termId }}
                                                projectId={activeProject.id}
                                                cwd={activeProject.path}
                                            />
                                        </div>
                                    </div>
                                )
                            })}
                        </TermGrid>
                    ) : (
                        <SplitView
                            node={activeTab.root}
                            projectId={activeProject.id}
                            cwd={activeProject.path}
                            tabId={activeTab.id}
                            zoomedPane={effectiveZoom}
                            paneNames={paneNames}
                        />
                    )}
                </div>
            </div>
            {composerOpen ? (
                <PromptComposer onClose={() => setComposerOpen(false)} />
            ) : hasAgentSession && composerDraft.trim() ? (
                // Only an UNSENT DRAFT earns a bar here. Talking to the agent in
                // front of you is what the terminal is for, so a permanent
                // "Write a prompt…" strip spent fixed height, and the frame's one
                // accent, advertising a composer whose real value (fan-out to
                // several sessions, @file, /snippet, image paste) is occasional.
                // A draft is different: it is state you would otherwise lose track
                // of, so its presence is the signal. Ctrl+Shift+I opens the
                // composer whether or not this bar is showing.
                <div
                    className="composer-launcher"
                    onClick={() => setComposerOpen(true)}
                    data-tip="Resume your prompt draft (Ctrl+Shift+I)"
                >
                    <span className="cl-icon"><Icon name="pencil" size={14} /></span>
                    <span className="cl-text">Resume your prompt draft…</span>
                    <span className="cl-draft">● draft</span>
                    <span className="cl-kbd">Ctrl+Shift+I</span>
                </div>
            ) : null}
        </div>
    )
}
