import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useStore } from "../store"
import { useSettings, aiModeAgents, type AgentPreset } from "../settings"
import {
    tasksByColumn,
    COLUMNS,
    formatCost,
    cardStatusLabel,
    DEFAULT_BOARD_PREFS,
    type BoardColumn,
    type BoardTask
} from "../board"
import {
    forwardTip,
    noSummaryLine,
    nowLine,
    segmentText,
    stripTip,
    tallySegments,
    type NowLine,
    type TallySegment
} from "../boardActivityView"
import type { DeckKeyStatus } from "../deck"
import { StatusFlag } from "./StatusFlag"
import { routeAgent, type RoutingRule } from "../routing"
import { Icon } from "./Icon"
import { getLastAt, relTime } from "../missionTail"
import { checkFailedFor } from "../agentSignals"
import { useKeyStatus } from "../keyStatus"

const COL_LABEL: Record<BoardColumn, string> = {
    todo: "Todo",
    doing: "Doing",
    review: "Review",
    done: "Done"
}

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
        const a = anchor.getBoundingClientRect()
        const b = menu.getBoundingClientRect()
        const gap = 3
        const edge = 8
        let top = a.bottom + gap
        // Flip above the caret when there isn't room below — the bottom-most
        // card in a full column, or any card once the column fills, is
        // exactly the case that used to leave the menu clipped and unreachable.
        if (top + b.height > window.innerHeight - edge) top = a.top - b.height - gap
        top = Math.max(edge, top)
        let left = a.right - b.width // right-aligned to the caret, as before
        left = Math.max(edge, Math.min(left, window.innerWidth - b.width - edge))
        setPos({ left, top })
    }, [open, aiAgents.length])

    return (
        <span className="board-dispatch">
            <button
                className="board-btn accent"
                data-tip={
                    noAiAgents
                        ? "No AI agent preset is configured — add one in Settings to dispatch"
                        : rule
                          ? describeRule(rule, projectName)
                          : undefined
                }
                disabled={noAiAgents}
                onClick={() => void dispatchBoardTask(task.id, { worktree })}
            >
                Dispatch{resolvedAgent ? ` · ${resolvedAgent.name}` : ""}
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
                onClick={() => setOpen((v) => !v)}
            >
                <Icon name="chevronDown" size={11} />
            </button>
            {open &&
                createPortal(
                    <>
                        <div className="menu-backdrop" onClick={() => setOpen(false)} />
                        <div
                            ref={menuRef}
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
                                            setOpen(false)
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

/** The now line's body for one card (spec §4.3-§4.5). */
function ActivityNow({ line, status }: { line: NowLine; status: DeckKeyStatus | undefined }): JSX.Element | null {
    const flag = line.kind !== "working" && line.flag && status ? <StatusFlag status={status} /> : null
    if (line.kind === "empty") {
        return (
            <div className="board-activity-now">
                {flag}
                <span className="board-activity-text board-activity-quiet">No tool calls yet</span>
            </div>
        )
    }
    if (line.kind === "last") {
        if (!flag && !line.text) return null
        return (
            <div className="board-activity-now">
                {flag}
                {line.text && <span className="board-activity-text board-activity-quiet">Last: {line.text}</span>}
            </div>
        )
    }
    return (
        <div className="board-activity-now" data-tip={line.tip}>
            {line.mark && <Icon name={line.mark} size={11} />}
            <span className="board-activity-text">{line.text}</span>
            {line.quiet && <span className="board-activity-since">{line.quiet}</span>}
        </div>
    )
}

/**
 * The tally line (spec §4.6). Separated by a gap, never a glyph: at the
 * minimum card width it wraps, and a `·` would land at a line's edge. Passed
 * and failed differ by word and by tick/cross before they differ by ink.
 */
function ActivityTally({ segments, partial }: { segments: TallySegment[]; partial: boolean }): JSX.Element {
    return (
        <div className="board-activity-tally">
            {segments.map((seg) => {
                if (seg.kind === "files" || seg.kind === "commands") {
                    return (
                        <span key={seg.kind} className={"board-tally-seg" + (partial ? " board-tally-floor" : "")}>
                            <span className="board-tally-num">{seg.n}</span> {seg.words}
                        </span>
                    )
                }
                if (seg.kind === "check") {
                    const tone = seg.result === "passed" ? " ok" : seg.result === "failed" ? " failed" : " none"
                    return (
                        <span key="check" className={"board-tally-seg board-tally-check" + tone}>
                            {seg.result && <Icon name={seg.result === "passed" ? "check" : "close"} size={10} />}
                            {seg.text}
                        </span>
                    )
                }
                return (
                    <span key={seg.kind} className="board-tally-seg" data-tip={seg.kind === "elapsed" ? seg.tip : undefined}>
                        {segmentText(seg)}
                    </span>
                )
            })}
        </div>
    )
}

/**
 * A card's activity strip, above the notes so an opened note cannot push it
 * out of sight. Doing shows a now line and the tally; Review, Done and a Todo
 * card that already ran show the tally alone. A missing summary in Doing says
 * which absence it is; elsewhere it shows nothing, because a card dispatched
 * before this feature never gets one and a line saying so would be noise.
 *
 * Not aria-live: a dozen cards updating every 2 s would talk over the user.
 */
function CardActivity({
    task,
    status,
    agentCommand,
    now
}: {
    task: BoardTask
    status: DeckKeyStatus | undefined
    /** The dispatched preset's command; undefined when that preset is gone. */
    agentCommand: string | undefined
    now: number
}): JSX.Element | null {
    const a = task.activity
    if (task.column === "doing" && !a) {
        const line = noSummaryLine(task, agentCommand)
        return (
            <div className="board-activity">
                <div className="board-activity-absent" data-tip={line.tip}>
                    {line.text}
                </div>
            </div>
        )
    }
    if (!a || !task.dispatchedAt) return null
    return (
        <div className="board-activity" data-tip={stripTip(a, now)}>
            {task.column === "doing" && <ActivityNow line={nowLine(a, status, now)} status={status} />}
            <ActivityTally segments={tallySegments(a, task.column, task.dispatchedAt, now)} partial={a.partial} />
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
    // A card's dot and its label describe the agent working the card, so they
    // read the derived status: `agentStatus` is what that agent last DID and it
    // outlives the process, so a card whose session had exited still carried
    // "Agent session is idle" and the resting form of a live one.
    const keyStatusOf = useKeyStatus()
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
    const dispatchBoardTask = useStore((s) => s.dispatchBoardTask)
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    const openChanges = useStore((s) => s.openChanges)
    const refreshTaskCost = useStore((s) => s.refreshTaskCost)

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
            {/* Both off until asked for, and saved per project. Native
                checkboxes: the system has no toggle grammar, and the checkmark
                is the state's form. The worktree one used to say "worktree"
                and default on, so every dispatch silently created a git
                worktree in a sibling folder. */}
            <div className="board-controls">
                <label
                    className="board-pref"
                    data-tip="Moving a card that has never run into Doing dispatches it, with the same agent and confirmations as Dispatch. A card that already ran only moves. Saved for this project."
                >
                    <input
                        type="checkbox"
                        checked={prefs.autoStart}
                        onChange={(e) => setBoardPref(activeProject.id, "autoStart", e.target.checked)}
                    />
                    Start agents when moved to Doing
                </label>
                {prefs.autoStart && aiAgents.length === 0 && (
                    <span className="board-pref-hint">
                        No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.
                    </span>
                )}
                <label
                    className="board-pref"
                    data-tip="Each dispatch creates a git worktree in a sibling folder and runs the agent there. Saved for this project."
                >
                    <input
                        type="checkbox"
                        checked={prefs.worktree}
                        onChange={(e) => setBoardPref(activeProject.id, "worktree", e.target.checked)}
                    />
                    Give the agent its own worktree
                </label>
            </div>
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
                            <span className="section-label">{COL_LABEL[col]}</span>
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
                            {grouped[col].map((t) => {
                                const raw = t.termId ? agentStatus[t.termId] : undefined
                                const status =
                                    t.termId && raw
                                        ? keyStatusOf({ termId: t.termId, status: raw })
                                        : undefined
                                // Module-map reads, not store state: these change on
                                // the pty stream and must not churn React. The board
                                // already re-renders on its own cost tick, which is
                                // often enough for a duration measured in minutes.
                                const label = status
                                    ? cardStatusLabel(
                                          status,
                                          t.column,
                                          t.termId ? relTime(Date.now(), getLastAt(t.termId)) : "",
                                          !!t.termId && checkFailedFor(t.termId)
                                      )
                                    : ""
                                // Starting: the card waits on its own dispatch (and
                                // any confirm it opens) in Todo. It cannot be moved,
                                // dragged or deleted out from under that dispatch.
                                const starting = !!startingCards[t.id]
                                const busyTip = starting ? "Unavailable while the agent starts" : undefined
                                const agentId = t.agentId ?? (t.termId ? termAgents[t.termId] : undefined)
                                const agentCommand = agentId ? agents.find((a) => a.id === agentId)?.command : undefined
                                return (
                                    <div
                                        key={t.id}
                                        className="board-card"
                                        draggable={!starting && notesHover !== t.id}
                                        aria-busy={starting || undefined}
                                        onDragStart={(e) => e.dataTransfer.setData("text/board-task", t.id)}
                                    >
                                        <div className="board-card-title">{t.title}</div>
                                        {t.column === "todo" && !t.dispatchedAt && failedStarts[t.id] && !starting && (
                                            <div className="board-activity-note">
                                                Couldn't start the agent. Use Dispatch to try again.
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
                                            {t.cost !== undefined && t.cost > 0 && (
                                                <span
                                                    className="board-card-cost"
                                                    data-tip={
                                                        `About ${formatCost(t.cost)} of agent work` +
                                                        (t.costTokens ? ` · ${t.costTokens.toLocaleString()} tokens` : "") +
                                                        `\nEverything this project's agents did while the card was open${t.endedAt ? "" : " (still running)"}.`
                                                    }
                                                >
                                                    {formatCost(t.cost)}
                                                </span>
                                            )}
                                            {t.column === "todo" && starting && (
                                                // The accent fill means "the act"; the act is
                                                // underway, so a static word replaces it.
                                                <span className="board-starting" aria-live="polite">
                                                    Starting…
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
                                                    Jump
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
                                                    data-tip={busyTip ?? "Move back"}
                                                    disabled={starting}
                                                    onClick={() => void moveOrStart(t.id, COLUMNS[idx(t.column) - 1])}
                                                >
                                                    ‹
                                                </button>
                                            )}
                                            {idx(t.column) < COLUMNS.length - 1 && (
                                                <button
                                                    className="board-btn"
                                                    data-tip={busyTip ?? forwardTip(t, prefs.autoStart)}
                                                    disabled={starting}
                                                    onClick={() => void moveOrStart(t.id, COLUMNS[idx(t.column) + 1])}
                                                >
                                                    ›
                                                </button>
                                            )}
                                            <button
                                                className="board-btn board-del"
                                                data-tip={busyTip ?? "Delete"}
                                                disabled={starting}
                                                onClick={() => removeBoardTask(t.id)}
                                            >
                                                ×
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
