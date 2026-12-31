import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { glossaryTip } from "../glossary"
import { undoToast } from "../toast"
import { useStore, actedAfter } from "../store"
import { useSettings, aiModeAgents, type AgentPreset } from "../settings"
import {
    tasksByColumn,
    COLUMNS,
    COLUMN_LABEL,
    emptyColumnHint,
    cardStatusLabel,
    DEFAULT_BOARD_PREFS,
    type BoardColumn,
    type BoardTask
} from "../board"
import { backTip, cardFlag, forwardTip, jumpLabel } from "../boardActivityView"
import { CardActivity } from "./CardActivity"
import { BoardControls } from "./BoardControls"
import { routeAgent, type RoutingRule } from "../routing"
import { Icon } from "./Icon"
import { getLastAt, relTime } from "../missionTail"
import { checkFailedFor } from "../agentSignals"
import { useKeyStatus } from "../keyStatus"
import { cardProgress } from "../hookProgress"
import { useCardCollisions } from "../useCardCollisions"
import { CardCollision } from "./CardCollision"
import { boardCostTotal, cardCostText, cardCostTip } from "../cardCostView"
import { placeFloating } from "../floating"
import { usePopover } from "./usePopover"
import { useMenuKeys } from "./useMenuKeys"

/**
 * Human-readable reason a rule matched, for the dispatch control's `data-tip`.
 * An automatic choice you cannot trace is what makes routing feel unpredictable.
 */
function describeRule(rule: RoutingRule, projectName: string): string {
    switch (rule.kind) {
        case "always":
            return "Routed by rule: always"
        case "title":
            return `Routed by rule: title contains "${rule.pattern}"`
        case "titleGlob":
            return `Routed by rule: title matches "${rule.pattern}"`
        case "project":
            return `Routed by rule: project is ${projectName}`
        default:
            return "Routed by rule"
    }
}

/**
 * A card's Dispatch control: a split button naming the resolved agent, plus a
 * chevron opening a menu of AI-mode presets to override it for this dispatch
 * only.
 *
 * The override menu is rendered through a portal to `<body>` and positioned
 * from the caret's rect, in `useLayoutEffect`, the same way `LaunchOptions`
 * positions its popover. It used to be `position: absolute; top: 100%` inside
 * `.board-cards`, which sets `overflow-y: auto` — and per the CSS overflow
 * spec, one axis set to `auto`/`hidden` forces the other axis (here
 * `overflow-x`) to compute as `auto` too, so the menu was clipped the moment a
 * card sat near the bottom of a full column. A portal leaves that scrolling
 * ancestor entirely, so it can no longer clip the menu; positioning flips the
 * menu above the caret when there isn't room below, and clamps horizontally
 * so a narrow column doesn't push it off the edge of the viewport either.
 */
function CardDispatch({
    task,
    projectId,
    projectName,
    agents,
    aiAgents,
    routingRules,
    defaultAgentId,
    worktree,
    dispatchBoardTask
}: {
    task: BoardTask
    projectId: string
    projectName: string
    agents: AgentPreset[]
    aiAgents: AgentPreset[]
    routingRules: RoutingRule[]
    defaultAgentId: string
    worktree: boolean
    dispatchBoardTask: (id: string, opts: { worktree: boolean; agentId?: string }) => Promise<boolean>
}): JSX.Element {
    const [open, setOpen] = useState(false)
    const caretRef = useRef<HTMLButtonElement>(null)
    const menuRef = useRef<HTMLDivElement>(null)
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

    // Computed here, in the render body, not inside a useSettings selector —
    // routeAgent builds a fresh object every call, which would spin the same
    // infinite-loop bug the comment above TaskBoard's own selectors describes.
    const routed = routeAgent(routingRules, { title: task.title, projectId }, aiAgents, defaultAgentId)
    const resolvedAgent = agents.find((a) => a.id === routed.agentId)
    const rule = routed.ruleId ? routingRules.find((r) => r.id === routed.ruleId) : undefined
    const noAiAgents = aiAgents.length === 0

    useLayoutEffect(() => {
        if (!open) return
        const anchor = caretRef.current
        const menu = menuRef.current
        if (!anchor || !menu) return
        const b = menu.getBoundingClientRect()
        // Right-aligned to the caret; flips above it when there isn't room
        // below — the bottom-most card in a full column is exactly the case
        // that used to leave the menu clipped and unreachable.
        const p = placeFloating(
            anchor.getBoundingClientRect(),
            { width: b.width, height: b.height },
            { width: window.innerWidth, height: window.innerHeight },
            { side: "bottom", align: "end", gap: 3 }
        )
        setPos({ left: p.left, top: p.top })
    }, [open, aiAgents.length])
    // Escape, an outside press that still lands (the click on `›` Move forward
    // used to be spent closing this menu), focus in and back out.
    const closeMenu = (): void => {
        setOpen(false)
        setPos(null)
    }
    usePopover({ open, onClose: closeMenu, popoverRef: menuRef, anchorRef: caretRef, ready: pos !== null })
    const menuKeys = useMenuKeys(menuRef, closeMenu)

    return (
        <span className="board-dispatch">
            <button
                className="board-btn accent"
                data-tip={
                    noAiAgents
                        ? "No AI agent preset is configured — add one in Settings to dispatch"
                        : rule
                          ? `${describeRule(rule, projectName)} · ${glossaryTip("dispatch")}`
                          : glossaryTip("dispatch")
                }
                disabled={noAiAgents}
                onClick={() => void dispatchBoardTask(task.id, { worktree })}
            >
                {/* The verb holds; only the agent's name gives way at 900px. */}
                <span className="board-dispatch-verb">Dispatch</span>
                {resolvedAgent && <span className="board-dispatch-agent">&nbsp;· {resolvedAgent.name}</span>}
            </button>
            <button
                ref={caretRef}
                className="board-btn accent board-dispatch-caret"
                aria-label="Choose an agent"
                data-tip={
                    noAiAgents
                        ? "No AI agent preset is configured — add one in Settings to dispatch"
                        : "Override the agent for this dispatch"
                }
                disabled={noAiAgents}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => (open ? closeMenu() : setOpen(true))}
            >
                <Icon name="chevronDown" size={11} />
            </button>
            {open &&
                createPortal(
                    <>
                        <div
                            ref={menuRef}
                            role="menu"
                            aria-label="Dispatch with"
                            onKeyDown={menuKeys}
                            className="agent-menu board-dispatch-menu"
                            // Hidden until measured (0-sized on the first paint), so it
                            // never flashes at the top-left before position is known.
                            style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
                        >
                            {aiAgents.map((a) => (
                                <div key={a.id} className="agent-menu-row">
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className="agent-menu-name"
                                        onClick={() => {
                                            closeMenu()
                                            void dispatchBoardTask(task.id, { worktree, agentId: a.id })
                                        }}
                                    >
                                        {a.name}
                                    </button>
                                </div>
                            ))}
                        </div>
                    </>,
                    document.body
                )}
        </span>
    )
}

/**
 * A card's notes behind a disclosure. Collapsed by default and not persisted:
 * notes are reference material, not the card's identity. Plain React text
 * (pre-wrap in CSS) - never HTML or markdown, because notes can carry text that
 * came from a web page. The caret's form (right vs down) and aria-expanded carry
 * the state, not colour.
 */
/**
 * `onPointerOverBody` reports the pointer entering/leaving the notes text, so
 * the card can stop being draggable there: in a `draggable` element a press
 * starts a drag, which makes the notes impossible to select and copy.
 */
function CardNotes({ notes, onPointerOverBody }: { notes: string; onPointerOverBody: (over: boolean) => void }): JSX.Element {
    const [open, setOpen] = useState(false)
    return (
        <div className="board-card-notes">
            <button
                type="button"
                className="board-btn board-notes-toggle"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
            >
                <Icon name={open ? "chevronDown" : "chevronRight"} size={11} />
                Notes
            </button>
            {open && (
                <div
                    className="board-notes-body"
                    onPointerEnter={() => onPointerOverBody(true)}
                    onPointerLeave={() => onPointerOverBody(false)}
                >
                    {notes}
                </div>
            )}
        </div>
    )
}

/**
 * Per-project task board: create task cards, dispatch one to an agent (in the
 * project itself, or in its own git worktree if you ask for one), and track it
 * across Todo · Doing · Review · Done.
 *
 * A dispatched card auto-moves to Review on EVIDENCE that its agent produced
 * something — file changes since the session started — not merely because the
 * agent went quiet. Going quiet is not finishing: a one-second thinking pause
 * used to file a card as done. So a card can legitimately sit in Doing with a
 * quiet agent, and the status dot's label says which of the two it is.
 */
export function TaskBoard(): JSX.Element {
    const activeProject = useStore((s) => s.projects.find((p) => p.id === s.activeId))
    const boardTasks = useStore((s) => s.boardTasks)
    // The card whose notes text is under the pointer: not draggable while it is.
    const [notesHover, setNotesHover] = useState<string | null>(null)
    const agentStatus = useStore((s) => s.agentStatus)
    // The stable record, derived per card below (never a derived selector: a
    // fresh object per render is the getSnapshot loop).
    const hooked = useStore((s) => s.hooked)
    const isHooked = useStore((s) => s.isHooked)
    // `isHooked` reads these from settings; subscribing makes a listener
    // toggle or restart re-render the card lines instead of waiting for the
    // next store change. Primitives, so no getSnapshot loop.
    useSettings((s) => s.mcpServer.enabled)
    useSettings((s) => s.listenerEpoch)
    // A card's dot and its label describe the agent working the card, so they
    // read the derived status: `agentStatus` is what that agent last DID and it
    // outlives the process, so a card whose session had exited still carried
    // "Agent session is idle" and the resting form of a live one.
    const keyStatusOf = useKeyStatus()
    // Called in the body, never inside a selector (it builds a fresh Map). The
    // 1s tick below repaints it, as it already does for the dot's label.
    const sessionTallies = useStore((s) => s.sessionTallies)
    const tallies = sessionTallies()
    const boardView = useStore((s) => s.view)
    // getLastAt and checkFailedFor read module Maps that the pty path mutates
    // WITHOUT a set(), so nothing here would re-render when they change: the
    // dot's label would freeze, and could keep claiming "no file changes yet"
    // after a check had actually failed - the one case it exists to report.
    // Same tick MissionControl/OverviewView/DeckStatus use for the same reason,
    // and only while the board is on screen.
    const [, setDotTick] = useState(0)
    useEffect(() => {
        if (boardView !== "tasks") return
        setDotTick((t) => t + 1)
        const iv = setInterval(() => setDotTick((t) => t + 1), 1000)
        return () => clearInterval(iv)
    }, [boardView])
    const addBoardTask = useStore((s) => s.addBoardTask)
    // Every move — drop, ‹/› — goes through moveOrStart, so the auto-start rule
    // has one door and no gesture can bypass it.
    const moveOrStart = useStore((s) => s.moveOrStart)
    const boardPrefs = useStore((s) => s.boardPrefs)
    const setBoardPref = useStore((s) => s.setBoardPref)
    const startingCards = useStore((s) => s.startingCards)
    const failedStarts = useStore((s) => s.failedStarts)
    const termAgents = useStore((s) => s.termAgents)
    const removeBoardTask = useStore((s) => s.removeBoardTask)
    const restoreBoardTask = useStore((s) => s.restoreBoardTask)
    const renameBoardTask = useStore((s) => s.renameBoardTask)
    const dispatchBoardTask = useStore((s) => s.dispatchBoardTask)
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    const openChanges = useStore((s) => s.openChanges)
    const refreshTaskCost = useStore((s) => s.refreshTaskCost)
    // Running cards whose trees touch the same files. A heads-up, never a block.
    const collisions = useCardCollisions(activeProject?.id, activeProject?.path)

    // Select the stable slices and derive in the render body — filtering or
    // routing *inside* a useSettings/useStore selector returns a fresh array or
    // object every render, which zustand reads as a new value and spins into an
    // infinite update loop (React #185). See TaskBoard.tsx's costKey comment
    // above and ChangesModal.tsx:49-51 for two real instances of this bug.
    const agents = useSettings((s) => s.agents)
    const routingRules = useSettings((s) => s.routingRules)
    const defaultAgentId = useSettings((s) => s.defaultAgentId)
    // Only AI-mode presets can run a task; normal-mode ones are plain commands.
    const aiAgents = useMemo(() => aiModeAgents(agents), [agents])

    const [draft, setDraft] = useState("")
    // The card whose title is being edited, and the text in its field.
    const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
    const commitRename = (): void => {
        if (renaming) renameBoardTask(renaming.id, renaming.text)
        setRenaming(null)
    }
    // A rename begun from the keyboard hands focus back to the title it came
    // from; without this it fell to <body> when the field unmounted.
    const refocusTitle = useRef<string | null>(null)
    useEffect(() => {
        if (renaming || !refocusTitle.current) return
        const id = refocusTitle.current
        refocusTitle.current = null
        document.querySelector<HTMLElement>(`.board-card-title[data-task="${CSS.escape(id)}"]`)?.focus()
    }, [renaming])
    // One click deleted a card for good, next to the `›` it is easy to miss
    // for (audit2 CONTROLS-7). Same promise as a closed terminal: Undo.
    const deleteCard = (id: string): void => {
        const all = useStore.getState().boardTasks
        const at = all.findIndex((x) => x.id === id)
        if (at < 0) return
        const task = all[at]
        removeBoardTask(id)
        undoToast(`Deleted "${task.title.length > 40 ? task.title.slice(0, 40) + "…" : task.title}"`, () =>
            restoreBoardTask(task, at)
        )
    }

    // Price dispatched cards when the board opens, when one is dispatched, and
    // when its agent settles or it finishes.
    //
    // The dependency is a key built from id + endedAt + agent status, deliberately
    // NOT the cost itself — refreshTaskCost writes cost back into boardTasks, so
    // depending on the whole array (or on cost) would re-trigger this effect with
    // every write and spin forever. Neither the build nor typecheck catches that;
    // only running the app does.
    const dispatched = boardTasks.filter((t) => t.dispatchedAt && t.projectId === activeProject?.id)
    const costKey = dispatched
        .map((t) => `${t.id}:${t.endedAt ?? "live"}:${t.termId ? (agentStatus[t.termId] ?? "") : ""}`)
        .join(",")
    useEffect(() => {
        for (const id of costKey ? costKey.split(",").map((s) => s.split(":")[0]) : []) {
            void refreshTaskCost(id)
        }
    }, [costKey, refreshTaskCost])

    if (!activeProject) {
        return (
            <div className="empty-state">
                <p>No project selected.</p>
            </div>
        )
    }

    const grouped = tasksByColumn(boardTasks, activeProject.id)
    const add = (): void => {
        if (draft.trim()) {
            addBoardTask(activeProject.id, draft)
            setDraft("")
        }
    }
    const idx = (c: BoardColumn): number => COLUMNS.indexOf(c)
    // Derived here, not in the selector: `?? DEFAULT_BOARD_PREFS` inside one is
    // stable today, but any object built there would spin the render loop.
    const prefs = boardPrefs[activeProject.id] ?? DEFAULT_BOARD_PREFS
    const now = Date.now()

    return (
        <div className="board">
            <BoardControls
                prefs={prefs}
                noAiAgents={aiAgents.length === 0}
                setPref={(key, value) => setBoardPref(activeProject.id, key, value)}
                total={boardCostTotal(boardTasks, activeProject.id)}
                empty={COLUMNS.every((c) => (grouped[c]?.length ?? 0) === 0)}
            />
            <div className="board-cols">
                {COLUMNS.map((col) => (
                    <div
                        key={col}
                        className="board-col"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                            const id = e.dataTransfer.getData("text/board-task")
                            if (id) void moveOrStart(id, col)
                        }}
                    >
                        <div className="board-col-head">
                            <span className="section-label">{COLUMN_LABEL[col]}</span>
                            <span className="muted small">{grouped[col].length}</span>
                        </div>

                        {col === "todo" && (
                            <div className="board-add">
                                <textarea
                                    className="board-add-input"
                                    placeholder="New task… (Enter to add; paste a checklist for many)"
                                    value={draft}
                                    onChange={(e) => setDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key !== "Enter") return
                                        // A textarea so a pasted checklist keeps its
                                        // line breaks — but almost every card is one
                                        // line, and Enter is what a one-line field is
                                        // expected to do. Shift+Enter still types a
                                        // newline, paste is untouched (it doesn't use
                                        // this key), and Ctrl/Cmd+Enter keeps working
                                        // for anyone who learned it.
                                        if (e.shiftKey) return
                                        e.preventDefault()
                                        add()
                                    }}
                                />
                                <div className="board-add-foot">
                                    <button className="accent" onClick={add} disabled={!draft.trim()}>
                                        Add
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="board-cards">
                            {grouped[col].length === 0 && emptyColumnHint(col, prefs.autoStart, aiAgents.length === 0) && (
                                <p className="board-col-empty">{emptyColumnHint(col, prefs.autoStart, aiAgents.length === 0)}</p>
                            )}
                            {grouped[col].map((t) => {
                                const raw = t.termId ? agentStatus[t.termId] : undefined
                                // The store's tally for this card's session - the
                                // same one the deck strip and Mission count - or
                                // undefined when no tab holds it. Its presence is
                                // also how a restored pane, which has no status
                                // entry yet, still gets a dot: it used to show no
                                // mark at all while it sat in Doing offering Jump.
                                const tally = t.termId ? tallies.get(t.termId) : undefined
                                const status =
                                    t.termId && (raw || tally)
                                        ? keyStatusOf({ termId: t.termId, status: raw ?? "idle" })
                                        : undefined
                                const flag =
                                    t.column === "doing" || t.column === "review"
                                        ? cardFlag(tally?.verdict, t.termId ? relTime(Date.now(), getLastAt(t.termId)) : "")
                                        : null
                                // Module-map reads, not store state: these change on
                                // the pty stream and must not churn React. The board
                                // already re-renders on its own cost tick, which is
                                // often enough for a duration measured in minutes.
                                const hookedHere = !!t.termId && isHooked(t.termId)
                                const label = status
                                    ? cardStatusLabel(
                                          status,
                                          t.column,
                                          t.termId ? relTime(Date.now(), getLastAt(t.termId)) : "",
                                          !!t.termId && checkFailedFor(t.termId),
                                          hookedHere
                                      )
                                    : ""
                                // What the agent itself said, for a hooked pane only.
                                // `actedAfter` is a module read like getLastAt: an act
                                // since the declaration hands the card back to the guess.
                                const h = hookedHere && t.termId ? hooked[t.termId] : undefined
                                const progress = cardProgress(
                                    h,
                                    status,
                                    !!t.termId && !!h?.last && actedAfter(t.termId, h.last.at)
                                )
                                // Starting: the card waits on its own dispatch (and
                                // any confirm it opens) in Todo. It cannot be moved,
                                // dragged or deleted out from under that dispatch.
                                const starting = !!startingCards[t.id]
                                // aria-disabled, not disabled: Chromium sends a disabled
                                // button no hover, so the reason in its tip could
                                // never be read (DESIGN.md, Disabled controls).
                                const busyTip = starting ? "Unavailable while the agent starts" : undefined
                                const agentId = t.agentId ?? (t.termId ? termAgents[t.termId] : undefined)
                                const agentCommand = agentId ? agents.find((a) => a.id === agentId)?.command : undefined
                                return (
                                    <div
                                        key={t.id}
                                        className="board-card"
                                        draggable={!starting && notesHover !== t.id && renaming?.id !== t.id}
                                        aria-busy={starting || undefined}
                                        onDragStart={(e) => e.dataTransfer.setData("text/board-task", t.id)}
                                    >
                                        {renaming?.id === t.id ? (
                                            <input
                                                className="board-card-rename"
                                                autoFocus
                                                aria-label="Task title"
                                                value={renaming.text}
                                                onChange={(e) => setRenaming({ id: t.id, text: e.target.value })}
                                                onBlur={commitRename}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter") {
                                                        // Focus returns to the title button during this
                                                        // keydown; without this the same Enter would then
                                                        // activate it and reopen the rename.
                                                        e.preventDefault()
                                                        refocusTitle.current = t.id
                                                        commitRename()
                                                    }
                                                    if (e.key === "Escape") {
                                                        // Not the board's or a modal's Escape too.
                                                        e.stopPropagation()
                                                        refocusTitle.current = t.id
                                                        setRenaming(null)
                                                    }
                                                }}
                                            />
                                        ) : (
                                            // A button, so the keyboard reaches it: Enter, Space or
                                            // F2 renames. A mouse click does nothing (detail > 0) -
                                            // a single click renaming would fire on every card grab
                                            // - and a double-click renames, as it always did.
                                            <button
                                                type="button"
                                                className="board-card-title"
                                                data-task={t.id}
                                                data-tip="Double-click, or Enter, to rename"
                                                onClick={(e) => {
                                                    if (e.detail === 0) setRenaming({ id: t.id, text: t.title })
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === "F2") {
                                                        e.preventDefault()
                                                        setRenaming({ id: t.id, text: t.title })
                                                    }
                                                }}
                                                onDoubleClick={() => setRenaming({ id: t.id, text: t.title })}
                                            >
                                                {t.title}
                                            </button>
                                        )}
                                        {t.column === "todo" && !t.dispatchedAt && failedStarts[t.id] && !starting && (
                                            <div className="board-activity-note">
                                                Couldn't start the agent. Use Dispatch to try again.
                                            </div>
                                        )}
                                        {t.column === "doing" && collisions[t.id] && (
                                            <CardCollision hits={collisions[t.id]} />
                                        )}
                                        {progress && (
                                            <div className="board-activity">
                                                <div className="board-activity-now" data-tip={progress.tip}>
                                                    <span className="board-activity-text">{progress.text}</span>
                                                </div>
                                            </div>
                                        )}
                                        <CardActivity task={t} status={status} agentCommand={agentCommand} now={now} />
                                        {t.notes && (
                                            <CardNotes
                                                notes={t.notes}
                                                onPointerOverBody={(over) =>
                                                    setNotesHover((cur) => (over ? t.id : cur === t.id ? null : cur))
                                                }
                                            />
                                        )}
                                        <div className="board-card-foot">
                                            {status && (
                                                <span
                                                    className={"tab-dot claude status-" + status}
                                                    role="img"
                                                    aria-label={label}
                                                    data-tip={label}
                                                />
                                            )}
                                            {flag && (
                                                <span
                                                    className={"ov-flag board-flag board-flag-" + flag.kind}
                                                    data-tip={label || undefined}
                                                >
                                                    {flag.text}
                                                </span>
                                            )}
                                            {/* The card's OWN session (matched transcript), not
                                                the project-wide window figure in `t.cost`, which
                                                counts every agent in the folder and now feeds only
                                                the run ledger. No match: nothing, never a guess. */}
                                            {t.activity?.usage && (
                                                <span
                                                    className="board-card-cost"
                                                    data-tip={cardCostTip(t.activity.usage, t.activity.partial, !t.endedAt)}
                                                >
                                                    {cardCostText(t.activity.usage)}
                                                </span>
                                            )}
                                            {t.column === "todo" && (
                                                // Always mounted, so the word is announced when
                                                // it appears: a live region created with its
                                                // text already in it is not. The accent fill
                                                // means "the act"; the act is underway, so a
                                                // static word replaces it.
                                                <span className="board-starting" aria-live="polite">
                                                    {starting ? "Starting…" : ""}
                                                </span>
                                            )}
                                            {t.column === "todo" && !starting && (
                                                <CardDispatch
                                                    task={t}
                                                    projectId={activeProject.id}
                                                    projectName={activeProject.name}
                                                    agents={agents}
                                                    aiAgents={aiAgents}
                                                    routingRules={routingRules}
                                                    defaultAgentId={defaultAgentId}
                                                    worktree={prefs.worktree}
                                                    dispatchBoardTask={dispatchBoardTask}
                                                />
                                            )}
                                            {t.termId && (t.column === "doing" || t.column === "review") && (
                                                <button className="board-btn" onClick={() => jumpToTerm(t.termId!)}>
                                                    {jumpLabel(tally?.verdict)}
                                                </button>
                                            )}
                                            {t.column === "review" && (
                                                <button
                                                    className="board-btn"
                                                    onClick={() =>
                                                        openChanges(t.worktree ?? activeProject.path, t.title)
                                                    }
                                                >
                                                    Diff
                                                </button>
                                            )}
                                            {idx(t.column) > 0 && (
                                                <button
                                                    className="board-btn"
                                                    aria-label={backTip(t)}
                                                    data-tip={busyTip ?? backTip(t)}
                                                    aria-disabled={starting || undefined}
                                                    onClick={() => {
                                                        if (!starting) void moveOrStart(t.id, COLUMNS[idx(t.column) - 1])
                                                    }}
                                                >
                                                    <Icon name="chevronLeft" size={12} />
                                                </button>
                                            )}
                                            {idx(t.column) < COLUMNS.length - 1 && (
                                                <button
                                                    className="board-btn"
                                                    aria-label={forwardTip(t, prefs.autoStart)}
                                                    data-tip={busyTip ?? forwardTip(t, prefs.autoStart)}
                                                    aria-disabled={starting || undefined}
                                                    onClick={() => {
                                                        if (!starting) void moveOrStart(t.id, COLUMNS[idx(t.column) + 1])
                                                    }}
                                                >
                                                    <Icon name="chevronRight" size={12} />
                                                </button>
                                            )}
                                            <button
                                                className="board-btn board-del"
                                                data-tip={busyTip ?? "Delete (you can undo)"}
                                                aria-label="Delete task"
                                                aria-disabled={starting || undefined}
                                                onClick={() => {
                                                    if (!starting) deleteCard(t.id)
                                                }}
                                            >
                                                <Icon name="close" size={12} />
                                            </button>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    )
}
