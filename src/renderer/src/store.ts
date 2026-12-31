import { create } from "zustand"
import type { FeedbackInput } from "../../shared/browserFeedbackFile"
import { agentSendBlock, forgetGone, pruneGone, recordGone, type AgentGone } from "./agentGone"
import type { NotifyState, BadgeState, Project, ChangeFile } from "../../preload/index"
import { useSettings, aiModeAgents, acceptsPromptArg, settingsLoaded, SHELL_LABELS } from "./settings"
import type { PresetNode, PresetTab, ShellKind } from "./settings"
import {
    type LayoutNode,
    type SplitDir,
    leaf,
    splitLeaf,
    splitLeafWith,
    removeLeaf,
    collectLeaves,
    firstLeaf,
    hasLeaf,
    isLayoutNode,
    pruneNeverStarted
} from "./layout"
import type { PipelineRun, PipelineStepState } from "./pipeline"
import { runnableSteps, sessionPlan, resolveTarget, failTarget, RUN_STEP_CAP, stepAgentProblem } from "./pipeline"
import { promptGate, PROMPT_SETTLE_MS, TAIL_BYTES } from "./promptGate"
import type { PromptGate } from "./promptGate"
import { gateActive, evaluateGate, maxAttempts, isCommandGate, commandGatePasses } from "./gate"
import { toast, undoToast } from "./toast"
import { jumpTarget } from "./jumpTarget"
import { moveTabTo, neighbourAfterClose, nextTabName, reopenIndex } from "./tabStrip"
import { setPasting, isPasting } from "./pasting"
import { WaitingNotices, waitingText } from "./waitingNotice"
import { toggleZoom } from "./paneNav"
import {
    pushClosed,
    restorePlan,
    reopenCommand,
    type ClosedSession
} from "./closedSessions"
import { paneRegistry } from "./paneRegistry"
import { diffDelivery, diffFallbackPrompt, type DiffAiKind } from "./diffai"
import { diffCommentsDelivery, resolveCommentTarget, reworkCardId, type PaneInfo } from "./diffComments"
import { useCommentQueue, queueKey } from "./diffCommentQueue"
import { LENSES, reviewPrompt, type Lens } from "./reviewLenses"
import {
    recordTail,
    forgetTail,
    hasBell,
    markLaunched,
    getFullTail,
    getLastAt,
    awaitedTermIds,
    stallsAt,
    promptFor,
    decisionIdOf
} from "./missionTail"
import { ECHO_LINES, paintsNewText } from "./paneEcho"
import { detectApproval } from "./approval"
import { describeKeys } from "./answered"
import {
    captureBaseline,
    ensureBaseline,
    adoptBaseline,
    forgetSignals,
    newPathsSince,
    baselineOf,
    markCheckFailed,
    clearCheckFailed
} from "./agentSignals"
import { holdersOf, holdersSummary, sameDir, type CwdHolder } from "./ownership"
import { recordExit, exitCodeOf, clearExit, recordNeverStarted, forgetCarry } from "./termExit"
import { ptyCreateOpts } from "./paneSpawn"
import { nextLayoutName, cleanLayoutName, uniqueLayoutName } from "./layoutPresets"
import { restoreTermModels } from "./models"
import {
    hasProcess,
    wantKind,
    wantRank,
    tallySession,
    type WantKind,
    type WantInput,
    type SessionTally
} from "./tileState"
import { wantsYouBadgeDescription } from "./deck"
import { agentInitCommand } from "./launchCommand"
import { recordMru, previousProjectId, orderByMru } from "./projectMru"
import { unreadByProject } from "./projectUnread"
import {
    parseChecklist,
    cleanCardTitle,
    reinsertTask,
    costWindow,
    restoreBoardTasks,
    restoreBoardPrefs,
    boardWatchList,
    DEFAULT_BOARD_PREFS,
    MAX_NOTES_LENGTH,
    type BoardTask,
    type BoardColumn,
    type BoardPrefs
} from "./board"
import { confirm } from "./confirm"
import { canCheckBusy, okToClose } from "./closeGuard"
import { trackIfAllowed } from "./track"
import { cleanLine } from "../../shared/safeText"
import { withInitialPrompt, launchShellOf, cardLaunchPrompt } from "../../shared/launchPrompt"
import {
    applyDeclared,
    applyFact,
    helpersPending,
    HELPER_SETTLE_MS,
    HELPER_SILENCE_MS,
    proven,
    releaseHelpers,
    runningTasks,
    stepFinished,
    type HookedPane
} from "./hookProgress"
import { isClaudeCommand } from "../../shared/hookLaunch"
import { askHooksConsentNow, shouldAskHooksConsent } from "./hooksConsent"
import { routeAgent } from "./routing"
import { createRunRecorder } from "./runRecorder"
import type { DeclaredSignal, HookFact } from "../../shared/attention"
import { isActivitySummary, type ActivitySummary } from "../../shared/boardActivity"
import { describeInclude, type IncludeReport } from "../../shared/worktreeInclude"
import { sessionLabel, tabBaseLabel } from "./paneName"
import {
    restoreBrowserState,
    validDevCommand,
    visitUrl,
    setCurrentUrl,
    withoutDevServerInit,
    findDevServerPane,
    type BrowserEntry
} from "./browserState"

/** An agent id is a preset id (e.g. "claude", "codex") or the literal "shell". */
export const SHELL = "shell"
export type MainView = "mission" | "tasks" | "terminal" | "editor" | "browser"
// working = producing output; waiting = finished a turn, your move (soft);
// attention = rang the bell / blocked on input, needs you now (loud); idle = quiet.
export type AgentStatus = "working" | "idle" | "attention" | "waiting"
/**
 * Where a status came from: the agent SAID so, or DevDeck worked it out.
 *
 * Not a field on the status and not a fifth status. `AgentStatus` answers "what
 * is this session", and every surface in the app reads it; this answers "how do
 * we know", which exactly one gate and one tooltip care about. Fusing them
 * would double the state space of a type that already fans out to eleven
 * surfaces, for a distinction ten of them do not make.
 */
export type SignalSource = "declared" | "inferred"

/**
 * What a session IS between the moment its pty is asked for and its first byte.
 *
 * Every launch path used to write `"working"` here, and that is a CLAIM: the
 * tile's own word for it is "mid-turn". At launch DevDeck holds one fact - a
 * process was requested - and no evidence at all about what it is doing. qa hit
 * the consequence by accident on a machine where a pty produced nothing: the
 * key pulsed clay and the tile read WORKING indefinitely, and unlike the glance
 * blip nothing healed it, because the reclassification to `waiting` is armed by
 * output and there was none. An honest signal cannot be worse than useless when
 * the fact behind it is missing, and this one was: it claimed activity that had
 * never existed, for as long as the tab stayed open.
 *
 * `idle` is the only status in the set that claims nothing. `wantsYou` is false
 * for it, so it never nags; it spends no accent; and its tile reads
 * `QUIET <ago>` off the launch instant `markLaunched` already stamps, which is
 * the one true sentence available - this session has been silent that long. The
 * first byte still makes it `working`, so nothing about a healthy launch
 * changes beyond a second or two of a quiet dot instead of a pulsing one, and
 * the pane itself carries the words ("Starting…" / "Still starting", the
 * product's existing spawning affordance, on the one surface with room for a
 * sentence).
 *
 * It is not the IDEAL answer, and the ideal one is not available from here: a
 * launched-but-silent session deserves its own form - a distinct dot and a
 * STARTING chip - and a fifth `AgentStatus` would paint `.status-starting`,
 * which no stylesheet defines. That is a designer's call and a CSS change, so
 * this picks the honest existing state and names the gap rather than inventing
 * a form nobody can see. One constant, so the three launch sites cannot drift
 * and a later STARTING state is one edit.
 */
const LAUNCH_STATUS: AgentStatus = "idle"

/** How long card activity waits before it is written to workspace.json (see persistActivity). */
const ACTIVITY_PERSIST_MS = 20_000

export interface Tab {
    id: string
    name: string
    root: LayoutNode
}

export interface AppNotification {
    id: string
    termId: string
    text: string
}

/** What happened to a "Send to agent" from Changes. */
export type DiffCommentSend =
    | { ok: true; label: string; reopened: boolean }
    /**
     * empty: nothing queued; none: no agent pane here; idle: only panes waiting
     * to be resumed or restarted; pick: more than one, choose; gone: the picked
     * pane is no longer running here.
     */
    | { ok: false; reason: "empty" | "none" | "idle" | "pick" | "gone" }

export type ActivityKind = "start" | "attention" | "close" | "pipeline"
export interface ActivityEvent {
    id: string
    ts: number
    termId: string
    label: string
    kind: ActivityKind
}

export interface AnySession {
    termId: string
    projectId: string
    projectName: string
    projectPath: string
    /** The owning tab's name. */
    tabName: string
    /** Display label for the session — a per-session rename, else the tab name. */
    sessionName: string
    agentId: string
    badge: string
    isAgent: boolean
    status: AgentStatus
}

/** One session's want: why it wants you, and when that started. */
interface Want {
    kind: WantKind
    /**
     * The instant this want began, ms epoch — what "longest" is measured on.
     *
     * Two sources because the two kinds of want BEGIN differently, not because
     * two clocks are kept: a hand-over starts at its status transition
     * (`pendingSince`), a stall starts at the session's last output
     * (`getLastAt` — the moment the silence being measured began). Using
     * `pendingSince` for a stall would be wrong rather than merely imprecise:
     * `ack` deletes that stamp, so an acknowledged stall would sort to 0 and
     * win the jump forever while a second, older stall stayed unreachable.
     */
    since: number
}

/** The serializable slice persisted to workspace.json. */
interface Persisted {
    termAgents: Record<string, string>
    termInit: Record<string, string>
    /** Per-terminal working-dir override (e.g. a git worktree path). */
    termCwd: Record<string, string>
    /** Per-session display-name override, independent of the tab name. */
    termNames: Record<string, string>
    /** Per-terminal shell override (else the global default shell). */
    termShells: Record<string, ShellKind>
    /** Per-terminal model picked at launch (`""` = DevDeck passes none); absent = the preset's. */
    termModels: Record<string, string>
    tabsByProject: Record<string, Tab[]>
    activeTabByProject: Record<string, string | undefined>
    activePaneByProject: Record<string, string | undefined>
    composerDrafts: Record<string, string>
    view: MainView
    /**
     * The view each project was last looking at. `view` remains the single live
     * value every consumer reads — this map only restores a project's place when
     * you come back to it, so switching projects no longer lands you in the
     * *previous* project's view pointed at this project's data. Same shape and
     * same reason as `activeTabByProject` / `activePaneByProject` above.
     */
    viewByProject: Record<string, MainView>
    termLayout: TermLayout
    boardTasks: BoardTask[]
    /** Per-project Task-board switches, keyed by project id. */
    boardPrefs: Record<string, BoardPrefs>
    /** Per-project browser: current URL, recents, dev-server command. */
    browserState: Record<string, BrowserEntry>
}

export type TermLayout = "tabs" | "grid" | "overview"

/** The layouts a build can restore from disk. `overview` is deliberately absent
 *  - it is the cross-project board, not a per-project layout to come back to. */
const TERM_LAYOUTS: readonly TermLayout[] = ["tabs", "grid", "overview"]

/**
 * Read the persisted terminal layout.
 *
 * workspace.json outlives the build that wrote it, and 0.12.0 wrote `canvas` -
 * a third layout, deleted in this release, that did what Grid does. Reading it
 * back as-is matched no branch in TerminalView, so the stage rendered nothing.
 * `canvas` therefore lands on **grid**, the layout that replaced it, and any
 * other unknown value on the same `tabs` default an absent key gets.
 */
/** The per-project layout to restore when the Live board closes. */
let layoutBeforeLiveBoard: TermLayout = "tabs"

const readTermLayout = (raw: unknown): TermLayout => {
    if (typeof raw !== "string") return "tabs"
    if ((TERM_LAYOUTS as readonly string[]).includes(raw)) return raw as TermLayout
    if (raw === "canvas") return "grid"
    return "tabs"
}

interface AppState extends Persisted {
    /**
     * Panes held un-spawned until the user says what to do, by reason.
     *
     * `"resume"` — a restored workspace: the agent's conversation is not live yet.
     * `"restart"` — this pane's process exited; spawning over the corpse without
     * asking is what used to destroy the evidence of why it died.
     *
     * One field rather than two, because the two cases want the same thing: hold
     * the mount, show why, and route the relaunch through the accounting.
     */
    paneHold: Record<string, "resume" | "restart">
    /** Release a held pane: clear the hold, and log the run if it is an agent. */
    releaseHold: (termId: string) => void
    projects: Project[]
    activeId: string | null
    /** Project ids, most recently used first (persisted to localStorage). */
    projectMru: string[]
    switchToPreviousProject: () => void
    /** Frozen MRU walk while the modifier is held; null when not cycling. */
    projectCycle: { order: string[]; index: number } | null
    cycleProject: () => void
    commitProjectCycle: () => void
    /** Esc during the walk: drop it and stay where you were. */
    cancelProjectCycle: () => void
    /**
     * When each project was last entered or left (ms epoch), this run only.
     * Read by `unreadByProject` and nothing else: a visit changes whether a
     * project's marker still nags, never what any session in it IS.
     */
    projectVisitedAt: Record<string, number>
    /**
     * Agents that want you, per project OTHER than the active one, counting
     * only wants that started after your last visit there. Absent at zero.
     * Not reactive - see `useProjectUnread` for the slices that repaint it.
     */
    unreadByProject: () => Record<string, number>
    init: () => Promise<void>
    /**
     * Non-null when workspace.json exists but could not be read, so nothing is
     * being persisted this session. Held in state (not a toast) because the
     * consequence lasts as long as the session does: a message that fades leaves
     * the user working for hours against a store that will never be written.
     */
    persistBlocked: { file: string; message: string } | null
    addProject: () => Promise<void>
    removeProject: (id: string) => Promise<void>
    setActiveProject: (id: string) => Promise<void>
    setProjectGroup: (id: string, group: string) => Promise<void>
    setProjectMeta: (
        id: string,
        meta: { emoji?: string; color?: string; name?: string; pinned?: boolean }
    ) => Promise<void>
    addProjectByPath: (path: string) => Promise<void>
    activeProject: () => Project | undefined

    view: MainView
    setView: (view: MainView) => void
    boardTasks: BoardTask[]
    /**
     * Add card(s) to Todo. Without `notes`, pasted multi-line text splits into one
     * card per line; with `notes` it is exactly one card (the notes belong to it).
     * Notes are display-only and never part of a dispatch prompt.
     */
    addBoardTask: (projectId: string, title: string, notes?: string) => void
    moveBoardTask: (id: string, column: BoardColumn) => void
    removeBoardTask: (id: string) => void
    /** Put back a card removed by `removeBoardTask` (the delete toast's Undo). */
    restoreBoardTask: (task: BoardTask, at: number) => void
    renameBoardTask: (id: string, title: string) => void
    /**
     * Price a dispatched card from the transcripts and cache it on the card. Reads
     * files on disk, so it's called on demand (board mount, card finishing) rather
     * than during render.
     */
    refreshTaskCost: (id: string) => Promise<void>
    /**
     * Hand a card to an agent. Resolves true once the session exists and the
     * card is in Doing; false for every refusal (no card, no project, no AI
     * preset, a cancelled confirm, a failed worktree, no session), which all
     * leave the card where it was.
     */
    dispatchBoardTask: (id: string, opts: { worktree: boolean; agentId?: string }) => Promise<boolean>
    /** Per-project Task-board switches (persisted). A project with no entry has both off. */
    boardPrefs: Record<string, BoardPrefs>
    setBoardPref: (projectId: string, key: keyof BoardPrefs, value: boolean) => void
    /**
     * Cards whose auto-start dispatch is in flight. Runtime-only: a dispatch does
     * not survive a restart, so neither may the claim that one is running.
     */
    startingCards: Record<string, true>
    /**
     * Cards whose dispatch failed with no message of its own: a failed worktree,
     * no session, or an auto-start that threw before the card reached Doing.
     * Not a cancel and not the no-preset refusal, which the user caused or the
     * board already explains. Runtime-only, cleared by the card's next move or
     * dispatch attempt.
     */
    failedStarts: Record<string, true>
    /**
     * The one door for a drag, keyboard or menu move. Into Doing, with the
     * project's auto-start on, for a card that was never dispatched and is not
     * already starting, it dispatches instead of moving: the card stays put and
     * `dispatchBoardTask` moves it on success, so a refusal leaves nothing to
     * revert. A drop while that card is starting is ignored. Anything else is a
     * plain `moveBoardTask`.
     */
    moveOrStart: (id: string, column: BoardColumn) => Promise<void>
    /** Store main's activity summary on a card and persist it (on a 20 s timer). Unknown ids and malformed summaries are ignored. */
    applyActivity: (cardId: string, s: ActivitySummary) => void
    /**
     * Agents already holding uncommitted changes in `cwd` — the "who is in here
     * already" question, asked before a second agent joins them rather than after
     * they have both written. Hits git per live session, so call it on demand.
     */
    /**
     * Who else is working in `cwd`, and how many sessions could not be checked.
     *
     * `unreadable` exists because the alternative was a `.catch(() => [])` that
     * turned a failed `git status` into "that session is holding nothing" — and
     * the caller renders that as "Its own checkout, so it can't collide with an
     * agent already working in this project", which is a false all-clear.
     */
    holdersIn: (cwd: string) => Promise<{ holders: CwdHolder[]; unreadable: number }>
    /**
     * The directory a session's git reads resolve against. Exposed because more
     * than one view asks the same question, and two spellings of it drifted
     * apart once already (`?? projectPath` vs `|| projectPath`, which differ for
     * an empty-string entry). One rule, one expression.
     */
    sessionCwd: (termId: string) => string
    /** Every AGENT pane whose working directory is `dir`, across all projects. */
    agentPanesInCwd: (dir: string) => { termId: string; cwd: string; agentId: string }[]
    /**
     * termId -> the CLI session id that pane resumed by id during THIS run.
     * In-memory only, never persisted: a pick or an inference is not a hook's
     * exact match, and `agent-sessions.json` never upgrades a guess (spec A2).
     */
    resumedThisRun: Record<string, string>
    noteResumed: (termId: string, sessionId: string) => void

    /**
     * Resolve once a session has printed its first byte and gone quiet for a
     * beat, or `false` if nothing arrived before the deadline.
     *
     * Exposed because readiness is not only the store's business: any surface
     * that spawns a session and then types into it needs the same answer, and
     * the alternative each one reached for was a hard-coded sleep.
     */
    whenReady: (termId: string, opts?: { settleMs?: number; timeoutMs?: number; liveOnly?: boolean }) => Promise<boolean>

    /**
     * The launch line a fresh pane's FIRST spawn should use instead of its
     * stored command, when the store arranged for its first prompt to travel as
     * the agent's argument. One-shot and memory-only: a restart, a restored
     * workspace or an undo-close must never replay the task.
     */
    takeLaunchCommand: (termId: string) => string | undefined

    flush: () => void
    termLayout: TermLayout
    setTermLayout: (layout: TermLayout) => void
    /**
     * The Live board (cross-project terminals; termLayout "overview") is
     * Mission's live mode, not a third Terminal layout. It still renders in
     * TerminalView's stage - each pty mounts once - so opening it remembers
     * the per-project layout and closing it puts that back and returns to Mission.
     */
    openLiveBoard: () => void
    closeLiveBoard: () => void

    // Activity feed
    activity: ActivityEvent[]
    activityOpen: boolean
    setActivityOpen: (open: boolean) => void
    clearActivity: () => void

    // AI usage / activity dashboard
    usageOpen: boolean
    setUsageOpen: (open: boolean) => void

    // Ideas report modal (More -> Ideas)
    ideasOpen: boolean
    setIdeasOpen: (open: boolean) => void

    // Per-project env-var editor (holds the project id being edited, or null)
    envEditorProject: string | null
    setEnvEditorProject: (projectId: string | null) => void

    // Per-project saved-commands editor (holds the project id being edited, or null)
    commandsEditorProject: string | null
    setCommandsEditorProject: (projectId: string | null) => void

    // Per-project appearance editor (holds the project id being edited, or null)
    identityEditorProject: string | null
    setIdentityEditorProject: (projectId: string | null) => void

    // Terminal record & replay (runtime-only)

    // Worktrees + change review (runtime-only)
    worktreesOpen: boolean
    setWorktreesOpen: (open: boolean) => void
    changesTarget: { cwd: string; label: string } | null
    openChanges: (cwd: string, label: string) => void
    closeChanges: () => void
    newAgentInWorktree: (agentId: string, branch: string, model?: string) => Promise<string | undefined>
    /** Put what a new tree's `.worktreeinclude` copied and skipped in the activity feed. */
    noteWorktreeInclude: (termId: string, include: IncludeReport | undefined) => void
    /** `agentId` hands the diff to a specific agent — omit for your default one. */
    aiOnDiff: (cwd: string, kind: DiffAiKind, agentId?: string) => Promise<void>

    // Pull request composer
    prTarget: { cwd: string; label: string } | null
    openPr: (cwd: string, label: string) => void
    closePr: () => void

    // Agent pipelines (runtime-only)
    pipelineRun: PipelineRun | null
    /** Transient signal: set by resumePipeline to release a paused checkpoint. */
    pipelineResume: boolean
    /** `viaTrigger` skips the pre-flight confirm — a file trigger is pre-authorized. */
    runPipeline: (pipelineId: string, viaTrigger?: boolean) => void
    stopPipeline: () => void
    /** Continue a run paused at a checkpoint step. */
    resumePipeline: () => void
    fireTrigger: (triggerId: string) => void

    // Overlays / panels (runtime-only)
    composerOpen: boolean
    setComposerOpen: (open: boolean) => void
    paletteOpen: boolean
    setPaletteOpen: (open: boolean) => void
    /**
     * Bumped to ask the active project's deck strip to open its launch popover
     * - the answer an inert "send to agent" control gives when clicked (there
     * is no agent session yet, so starting one is the fix).
     */
    launchAsk: number
    askLaunch: () => void
    extendOpen: boolean
    setExtendOpen: (open: boolean) => void
    searchOpen: boolean
    setSearchOpen: (open: boolean) => void
    reviewOpen: boolean
    setReviewOpen: (open: boolean) => void
    /** Spawn one agent session per lens to review the working-tree changes. */
    startReview: (lensIds: string[]) => Promise<void>
    shortcutsOpen: boolean
    setShortcutsOpen: (open: boolean) => void

    // Agent session awareness (runtime-only)
    agentStatus: Record<string, AgentStatus>
    /**
     * What each session's agent has STATED about itself, most recent only.
     *
     * A PROVENANCE axis, not a second status - the same shape of thing `seen`
     * is, and for the same reason. `agentStatus` stays the one fact every
     * surface reads and the one `wantsYou` counts; a declaration writes THAT
     * field, so a declared question and an inferred one land in one number and
     * eleven surfaces cannot come to disagree about it. What lives here is
     * where the fact came from, plus the two things only the agent could have
     * told us: its own words for the question, and the transcript path.
     *
     * So a surface that wants to distinguish them subscribes to this slice
     * (a stable reference between changes - do not derive a fresh object in a
     * selector, see the zustand trap in `keyStatus.ts`) and asks whether the
     * session it is about to describe has a record here. Absent means DevDeck
     * worked it out from bytes; present means the agent said so, and
     * `matchedBy` says how sure DevDeck is that it was THIS agent.
     *
     * Runtime-only and deliberately not persisted: it is a claim about a live
     * turn, and a restored one would be exactly the aged-transcript lie this
     * feature exists to remove.
     */
    declared: Record<string, DeclaredSignal>
    /**
     * A hook DevDeck received and could not attribute to any session.
     *
     * See `noteDeclared`. Kept out of `declared` because it belongs to no
     * termId; the count is what a settings surface would show to say "your
     * hooks are firing and DevDeck cannot tell which pane they are from".
     */
    unmatchedHooks: number
    /** One declared signal from an agent CLI's hook (main correlates it). */
    noteDeclared: (signal: DeclaredSignal) => void
    /**
     * What each HOOKED pane has said about its run (see hookProgress.ts): the
     * last declared state, untouched by inference; how many `Stop`s; which
     * sub-agents are running. Presence is what "hooked" means. Runtime-only,
     * for the same reason as `declared`.
     */
    hooked: Record<string, HookedPane>
    /** A non-state fact from a hooked session (session start, sub-agent start/stop). */
    noteHookFact: (fact: HookFact) => void
    /**
     * Whether this pane's agent reports its own state right now: it has hooked
     * this run AND the listener is still on. Off means no `Stop` can arrive, so
     * every reader falls back to the guess rather than wait forever.
     */
    isHooked: (termId: string) => boolean
    /**
     * Has this agent ended its turn with helpers still running that will wake
     * it? It is working, whatever its terminal looks like (`helpersPending`).
     */
    awaitsHelpers: (termId: string) => boolean
    /**
     * Sessions whose current state you have already looked at or acted on.
     *
     * An ACKNOWLEDGEMENT axis, not a state: `waiting` stays `waiting` whether
     * seen or not, and `resolveTileState` never receives this - only the
     * wants-you count and one CSS class read it. Keeping the line sharp is the
     * whole safety argument, because visibility-derived facts leaking into
     * classification is a defect this app has already paid to remove once.
     *
     * Deliberately runtime-only. A persisted acknowledgement map is a new schema
     * for a convenience, and a relaunch that lights everything up again is the
     * honest reset.
     */
    seen: Record<string, true>
    /**
     * Bumped when a jump lands on a pane (`jumpToTerm`). A pane that was
     * already the focused one gets no `focused` change, so its xterm never
     * took the keyboard back and "1"/Enter after a jump went to <body>.
     */
    paneFocusTick: number
    /**
     * Keystroke answers we have sent and not yet seen an outcome for.
     *
     * A record of what WE did, on the same axis as `seen` and under the same
     * rule: no classifier reads it, because "I pressed Approve" is not a fact
     * about the agent. Pressing Approve used to change nothing visible
     * anywhere - `pushActivity` writes to a feed reachable only from the
     * palette, and `markSeen` is deliberately excluded from the tile
     * classifier - so the honest next move was to press it again, into a live
     * agent. This is what the surfaces read to say "sent", and it stops short
     * of saying "accepted", which nobody knows until the agent's next byte.
     *
     * Runtime-only, like `seen`: a send that outlives the app has no outcome
     * left to report.
     */
    answered: Record<string, { at: number; keys: string }>
    /**
     * Sessions main refused an answer for because the agent has exited -
     * termId to the refused decision's id (agentGone.ts). Runtime-only. Read
     * by the tile, the dot and every count, so none of them calls the shell
     * left behind "waiting for you" right after the toast said it is gone.
     */
    agentGone: AgentGone
    /** A fact that refutes `agentGone` arrived for this pane (typing, a restart, a close). */
    forgetAgentGone: (termId: string) => void
    /** Main's decisions changed: a new prompt on a pane means an agent is there again. */
    pruneAgentGone: (snapshot: Readonly<Record<string, { id: string }>>) => void
    lastAgentTermId: string | null
    notifications: AppNotification[]
    dismissNotification: (id: string) => void
    /**
     * Whether main can actually deliver a desktop notification, and why the
     * last attempt failed. `null` until asked.
     *
     * A capability, not a setting: it belongs to the machine, so it is never
     * persisted and never written back into `AppSettings`. The Desktop-
     * notifications toggle reads it so it cannot show `on` over a channel that
     * delivers nothing - which is exactly what it did until 2026-09-10, when
     * the renderer's own `new Notification(...)` was measured to be denied and
     * silently dropped (see main/notify.ts for the measurement and the fix).
     */
    notifyState: NotifyState | null
    /** Ask main whether desktop notifications work here. Safe to call again. */
    refreshNotifyState: () => Promise<void>
    /**
     * Whether the Windows taskbar badge could be set, and why the last attempt
     * could not. `null` until the first push.
     *
     * A capability, like `notifyState`, and kept for the same reason: an
     * ambient signal that silently never appears is the F9 bug, so the one
     * process that can answer is asked and its answer is kept where a surface
     * can read it.
     */
    badgeState: BadgeState | null
    /**
     * The instant of the most recent wall-clock crossing that changed who wants
     * you — and the ONLY reason this is store state.
     *
     * A stall is not something an agent or the user did. It is silence passing a
     * threshold, so it writes nothing, and a component with no clock never comes
     * back to look. That is exactly how the taskbar badge came to be absent for
     * the one state it exists for: `DeckWants` subscribes to `seen`, `paneHold`,
     * `boardTasks` and `pipelineRun`, a stall touches none of them, and the flag
     * and the badge appeared only when some unrelated slice happened to move
     * (2026-09-12 verification, §3).
     *
     * The fix is NOT a second interval on the deck. Mission already has one, and
     * two clocks sampling one fact is the defect class this codebase has spent
     * two weeks removing - the crossing would then belong to whichever timer
     * fired first, and the deck and Mission could describe the same session
     * differently for up to a second. Instead the crossing becomes what every
     * other state change already is: a store write. `stallClock` below arms one
     * alarm for the next instant `wantKinds` could answer differently, and this
     * number moves only when it actually did.
     *
     * Nothing reads its VALUE. It is a repaint token, and it carries the instant
     * rather than a counter only so that a diagnostics dump can say when.
     */
    stallEpoch: number
    /**
     * A repaint token for main's decision cache (missionTail's `decisions`),
     * bumped by App.tsx each time a snapshot lands.
     *
     * A parsed prompt makes a session `attention` on every surface
     * (`keyStatusFor`), and the decision can arrive after the status flip that
     * repainted them. Without a store write the dot and the strip stayed
     * `waiting` while the tile's chip, on its own 1s tick, said NEEDS YOU.
     * Nothing reads the value.
     */
    decisionEpoch: number
    /**
     * How many agent sessions want you right now.
     *
     * THE number - the deck bar's control renders it and the taskbar badge is
     * handed it. One assembly of the facts, in one place, because the count and
     * the click and the badge each used to build their own and two of them
     * disagreed (see `wantKinds`).
     */
    wantsCount: () => number
    /**
     * Every agent session's verdict and want, keyed by termId - what the deck
     * strips summarise (sessionSummary.ts). The same facts and the same
     * `wantKind` as `wantsCount`, so a strip's "needs you" and the bar's
     * "want you" are one count split by project. Not reactive: callers
     * subscribe to the slices it reads, as DeckWants does.
     */
    sessionTallies: () => Map<string, SessionTally>
    /**
     * Push the wants-you count to the Windows taskbar overlay badge.
     *
     * Takes no argument and keeps no clock: it reads `wantsCount()`, the same
     * number the control renders, and it is called from the control's own
     * render effect - so the badge changes exactly when the deck changes and
     * cannot drift from it. Zero clears the badge rather than drawing a "0".
     */
    syncBadge: () => void
    sessions: () => AnySession[]
    /** A session's one name (paneName.ts sessionLabel), or "session" for a pane that is gone. */
    paneLabel: (termId: string) => string
    agentSessions: () => AnySession[]
    sendToAgent: (text: string) => boolean
    /**
     * Hand feedback built from other people's content (a page) to exactly
     * `termId`'s agent, or nothing. Refused here when the pane is not a live
     * agent's; main then writes it to a file in the pane's project and types
     * only a fixed line naming it, after probing that an agent is there and no
     * prompt is waiting (main/agentSend.ts). `error` is the toast's clause.
     */
    sendToTerm: (termId: string, input: FeedbackInput) => Promise<{ ok: true; file: string } | { ok: false; error: string }>
    /** Send the same text to every given terminal (fire-to-many). */
    broadcast: (termIds: string[], text: string) => void
    /**
     * Answer the permission prompt a surface showed. Main sends the keys only if
     * `decisionId` is still that session's live, unchanged decision.
     */
    respondApproval: (termId: string, keys: string, decisionId: string) => Promise<void>
    /** Send a line of text to a session, as if typed into its terminal. */
    replySession: (termId: string, text: string) => void
    /** Live agent panes with their working directory, for Changes' comment target. */
    diffCommentPanes: () => PaneInfo[]
    /**
     * Send the comments queued on `cwd`'s diff to the agent pane that owns it
     * (or `picked`), as one message. Clears the queue and moves the pane's card
     * from Review back to Doing on success; sends nothing otherwise.
     */
    sendDiffComments: (cwd: string, picked?: string) => DiffCommentSend
    /**
     * The user typed straight into this session's terminal.
     *
     * The one act DevDeck cannot see from the store, and the commonest way a
     * question actually gets answered - TerminalPane's `onData` is the only
     * path a keystroke takes to a pty. Without it the act axis would miss the
     * answer and the session would keep saying `attention` over an agent that
     * has moved on.
     */
    notePaneInput: (termId: string) => void
    setComposerDraft: (projectId: string, text: string) => void
    jumpToTerm: (termId: string) => void
    /**
     * Jump to the agent that has wanted you longest.
     *
     * Reads `wantKinds` - the same answer `wantsCount` is the size of - so the
     * count and the click can no longer disagree. They did: this filtered raw
     * `waiting|attention` and skipped anything acknowledged, while the count
     * includes a stall (which carries neither status) and deliberately refuses
     * to let `seen` dim one. The control rendered "N wants you", invited a
     * click, and then said there was nothing to open.
     *
     * Returns whether it actually moved, and that stays: a session can stop
     * wanting you between the paint and the click, which is a race no shared
     * derivation can close. What it no longer reports is a gap in the
     * derivation itself.
     */
    jumpToPending: () => boolean
    /**
     * Start `agentId` in `projectId`'s tabs, from the desktop (a strip's "+").
     * A visit: the project becomes active through `setActiveProject`, so it is
     * recorded in MRU and Ctrl+Shift+K returns to where you were. A phone
     * launch does not come here - it must not move the desktop (phoneLaunch.ts).
     */
    newTabIn: (projectId: string, agentId: string, initialCommand?: string, model?: string) => string | undefined

    tabsFor: (projectId: string) => Tab[]
    activeTab: (projectId: string) => Tab | undefined
    activePane: (projectId: string) => string | undefined
    agentOf: (termId: string) => string
    /** The project a terminal belongs to (by its tab), or undefined. */
    projectIdOfTerm: (termId: string) => string | undefined

    /**
     * With `background`, spawns without changing the view, active tab or active pane.
     * With `projectId`, adds the tab to that project instead of the active one
     * (a phone launch must not move the desktop - see phoneLaunch.ts).
     */
    newTab: (
        agentId: string,
        initialCommand?: string,
        label?: string,
        cwd?: string,
        shellKind?: ShellKind,
        /** `model`: this launch's model choice, overriding the preset's default. */
        opts?: {
            background?: boolean
            projectId?: string
            model?: string
            /** Use `label` as the whole name (a reopened tab keeps its own), with no number added. */
            exactName?: boolean
        }
    ) => string | undefined
    /** Make `url` the project's current page and its newest recent (search pages excepted). */
    setBrowserUrl: (projectId: string, url: string) => void
    /** Make `url` the project's current page without making it a recent: the page a wait is for. */
    setBrowserCurrent: (projectId: string, url: string) => void
    /** Store the project's dev-server command; an invalid one is ignored, a blank one clears it. */
    setDevCommand: (projectId: string, command: string) => void
    /** The dev-server pane this run started or adopted, per project. Memory only. */
    devServerTerm: Record<string, string>
    /**
     * The project's live dev-server pane id, else null. Live means its pty was
     * started this run and has not exited: a pane that merely exists (a
     * restored tab never mounted) is not running anything. Adopts a live shell
     * pane launched with `command` (default: the stored devCommand). A query -
     * it records nothing; startDevServer does.
     */
    devServerAlive: (projectId: string, command?: string) => string | null
    /**
     * Start the dev server in a background shell pane, or return the live one.
     * The pty is spawned here, not when the pane mounts: a background tab is
     * not mounted, and the Terminal view's visible tab is left alone.
     * Null for an invalid command, no shell to run, or a project that is not
     * the active one.
     */
    startDevServer: (projectId: string, command: string) => string | null
    /** Run a fixed command in a shell tab, focusing an existing one if it's already running it. */
    runCommandTab: (command: string, label?: string) => void
    splitActive: (dir: SplitDir, agentId: string) => void
    /**
     * Close a pane the way a person means it: the pane goes, and an undo toast
     * offers it back.
     *
     * This is deliberately the *default* name. The split used to be by view -
     * Tabs had undo, Overview and the since-deleted Canvas did not - which meant the two
     * cross-project surfaces silently lost a session on a mis-click. The safe
     * closer now owns the obvious name, and losing the undo takes an explicit
     * call to `closePaneSilent`.
     */
    closePane: (termId: string) => void
    /**
     * Close a pane with no undo offered.
     *
     * For closes a person did not ask for one pane at a time: a finished
     * pipeline step tidying itself up, or the multi-pane tab close, where an
     * undo that quietly restored one of three panes would lie.
     */
    closePaneSilent: (termId: string) => void
    /**
     * `closePane`, but asks first when the pane's shell is still running a
     * process (closeGuard.ts): Undo reopens the shell, not the dev server.
     * What every user-facing close button and Ctrl+W call.
     */
    requestClosePane: (termId: string) => Promise<void>
    closeActivePane: () => void
    /** The pane blown up to fill the stage, if any. Advisory: validZoom decides if it applies. */
    zoomedPane: string | undefined
    /** Zoom the given pane (default: the active one), or unzoom if it is already zoomed. */
    toggleZoomPane: (paneId?: string) => void
    /** Sessions closed this run, newest first, for undo. Not persisted: the ptys are gone. */
    closedSessions: ClosedSession[]
    /** Reopen the most recently closed session, resuming it where the agent supports it. */
    /**
     * Reopen a closed session: the one closed as `termId` when given (each
     * Undo toast names its own), else the newest. A `termId` that has left the
     * ring reopens nothing - never a different session than the toast named.
     */
    reopenLastClosed: (termId?: string) => void
    renameTab: (projectId: string, tabId: string, name: string) => void
    setActiveTab: (projectId: string, tabId: string) => void

    // Workspace presets (saved layouts) — stored in settings
    /** Rename a single session independently of its tab (empty clears the override). */
    renameSession: (termId: string, name: string) => void
    /** Save the project's layout under `name` (blank: the next free "Layout N"); returns the name used. */
    saveWorkspacePreset: (projectId: string, name?: string) => string | undefined
    /**
     * Called by TerminalPane immediately before it asks main to spawn `id`.
     *
     * Clears any never-started mark, so a pane that failed once and is being
     * restarted becomes persistable again the moment a real attempt is made.
     * This cannot key off incoming output: main REPLAYS a dead session's buffer
     * back over `pty:data` when a pane re-attaches (index.ts:377), so a corpse's
     * own failure notice arrives as a byte and "any byte means alive" marks a
     * session that never ran as live. That is not hypothetical - it is why the
     * first version of this filter did nothing at all.
     */
    noteSpawnAttempt: (id: string) => void
    /** Bumped on each pane's first spawn attempt this run, so liveness readers re-render. */
    spawnSeq: number
    /**
     * Open a saved layout as fresh sessions. With `replace`, the project's open
     * panes close first (each recorded for Reopen, like any close) so the layout
     * is what you get rather than something appended to what was there.
     */
    openWorkspacePreset: (presetId: string, opts?: { replace?: boolean }) => void
    deleteWorkspacePreset: (presetId: string) => void

    // Cross-panel drag (runtime-only): text a dragged file/table carries to an agent.
    dragPayload: string | null
    setDragPayload: (text: string | null) => void

    // A file+line handed from cross-project search to the editor to open (runtime-only).
    pendingEditorOpen: { path: string; line?: number } | null
    openInEditor: (projectId: string, path: string, line?: number) => void
    clearPendingEditorOpen: () => void

    // Tab drag-and-drop (runtime-only)
    draggingTabId: string | null
    setDraggingTabId: (id: string | null) => void
    reorderTabs: (projectId: string, fromTabId: string, toTabId: string) => void
    moveTabToPane: (
        projectId: string,
        sourceTabId: string,
        targetPaneId: string,
        dir: SplitDir,
        side: "before" | "after"
    ) => void
    focusPane: (projectId: string, termId: string) => void
    cycleTab: (dir: 1 | -1) => void
}

function newId(): string {
    return crypto.randomUUID()
}

const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** One per pane waiting on its helpers: see `watchHelpers`. */
const helperTimers = new Map<string, ReturnType<typeof setTimeout>>()
// When each agent entered a wants-you state (waiting/attention), for "jump to
// the oldest one that wants you".
const pendingSince = new Map<string, number>()
/**
 * Sessions the user has SENT something to since they last asked for input.
 *
 * The third state on the acknowledgement axis, and the one whose absence let
 * the glance defect survive its own fix. `seen` says you LOOKED at a session;
 * this says you ANSWERED it, and only the second is a reason to let the agent's
 * next byte call an attention event over.
 *
 * The route the bug took: a glance sets `seen`, the pane becomes visible, xterm
 * refits, the pty resizes, the shell repaints - and that byte, which the user
 * caused nothing of, satisfied a gate that read `seen`. So `attention` was
 * rewritten to `working` above a question still on screen, and `setStatus` then
 * dropped `seen` as well, which is why the key ended up wearing neither the `!`
 * nor the dimmed form: the acknowledgement that was supposed to dim the nag had
 * been consumed to destroy the state instead.
 *
 * A module Set rather than store state, for the reason `pendingSince` is one:
 * it is written from every keystroke, and no component reads it - what
 * components read is the classification it feeds. It is not `answered` either,
 * which is a record of what DEVDECK sent and is shown to the user as such;
 * typing "y" into the pane yourself is the same act and must not print a
 * `Sent "y"` row nobody caused.
 *
 * Cleared by a fresh bell (a new question is unanswered whatever the last one
 * was), by a fresh hand-back, and when the session goes away.
 */
const actedOn = new Set<string>()

/**
 * When the user last acted on each pane (any write on their behalf, or a
 * keystroke of their own). Unlike `actedOn` it is never cleared by a hand-back
 * or a bell: it answers one question, "has the user done something since the
 * agent last declared its state?", which decides whether a Board card may keep
 * repeating that declaration (hookProgress.ts `cardProgress`). A module Map for
 * the reason `actedOn` is a Set: written per keystroke, and must cost no render.
 */
const lastActAt = new Map<string, number>()

/** True when the user acted on `termId` after `at` (ms epoch). */
export function actedAfter(termId: string, at: number): boolean {
    return (lastActAt.get(termId) ?? 0) > at
}

/**
 * Sessions that have produced output since they handed back — one chunk of it.
 *
 * The evidence bar for the `waiting` half of the output gate, and it exists
 * because the two hand-over states differ IN KIND rather than in loudness:
 *
 *   - `attention` is TERMINAL. The agent rang once and nothing re-rings it, so
 *     only an act of the user's can authorise output to end it. That is
 *     `actedOn`, and it may hold for as long as the question is unanswered.
 *   - `waiting` is PROVISIONAL. It is the app's own inference from `agentIdleMs`
 *     of silence, and an agent that pauses that long mid-turn — waiting on an
 *     API, running a test suite — is ordinary. Its own continued output is
 *     exactly what refutes the inference, so `actedOn` cannot be the bar here:
 *     gating `waiting` on an act alone would trade a 2-4s false WORKING for a
 *     false "your move" lasting as long as the turn does, with nothing to
 *     self-heal it. That is the same lie, permanent, on the louder state.
 *
 * So the bar for a hand-back is that the output CONTINUE. One chunk is what a
 * repaint is — the pane becomes visible, xterm refits, the pty resizes and the
 * far end redraws in a single burst — and one chunk is therefore not a resumed
 * turn. A second chunk is, and a genuinely resumed agent sends it in the same
 * burst, so the wrong word lasts microseconds instead of seconds.
 *
 * A COUNT OF CHUNKS ALONE WAS NOT ENOUGH, and this is the last defect the gate
 * had. A tab REMOUNT delivers two chunks and no agent is behind either: main
 * replays the whole kept buffer on re-attach, and the remounted pane's refit
 * resizes the pty, which makes the far end redraw. Two chunks, one gesture,
 * ~6s of `WORKING` over a finished turn — reproduced in this file. So only a
 * chunk that puts characters on the screen the session was not already showing
 * banks here or spends what is banked (`paneEcho.ts` holds that test, and the
 * reason it is a character test rather than an event flag). The bar itself is
 * unchanged: output still has to continue.
 *
 * Re-armed by every fresh silence, not just the first: the idle timer clears
 * this when it confirms a session is still quiet. Without that, one glance
 * would spend the grace and the SECOND glance at the same session would blip
 * exactly as before.
 */
const spokeSinceHandback = new Set<string>()

/**
 * What each session's screen was showing WHEN IT HANDED BACK — its cleaned tail
 * at that moment, in `getFullTail`'s shape.
 *
 * Snapshotted once per hand-back (in `setStatus`, beside the other two
 * hand-back resets) rather than kept current per chunk, for two reasons. It is
 * the honest reference: the question a chunk arriving at a `waiting` session has
 * to answer is "has anything changed since the turn ended", so the thing it is
 * compared against must be the screen from then and must NOT move while a
 * remount replays the transcript over it. And it keeps a regex and an
 * allocation off the pty relay path: nothing here runs for a session that is
 * working, which is every chunk that matters for throughput.
 *
 * A module Map for the same reason `spokeSinceHandback` is a module Set: it is
 * written from the pty stream and no component reads it.
 */
const screenAt = new Map<string, string>()

/**
 * Forget that a session was answered, that it has spoken since handing back,
 * and what its screen was showing.
 *
 * Called on close, and by tests that drive the pty handler directly - the Sets
 * outlive a `useStore.setState`, so a case that left an entry behind would
 * make the next one pass for the wrong reason.
 */
export function clearActed(termId: string): void {
    actedOn.delete(termId)
    lastActAt.delete(termId)
    spokeSinceHandback.delete(termId)
    screenAt.delete(termId)
}

/**
 * Every write to a pty the renderer makes on the user's behalf.
 *
 * One function because "the user has answered this session" was being decided
 * in one place and acted on in another: the approval buttons recorded it, the
 * reply box, the composer's prompt, the broadcast and the pipeline did not, and
 * a session answered by any of those would have gone on saying `attention`
 * until it rang again - a nag over an agent that has plainly moved on, which is
 * the same lie pointing the other way.
 */
function writePty(termId: string, data: string): void {
    // The send stays first and stays unconditional: qa verified the keystroke
    // reaches the pty, and no bookkeeping here may become what decides whether
    // it goes.
    window.api.pty.input(termId, data)
    noteActed(termId)
}

/** Record that the user just typed into `termId` - by keys or by an answer main wrote. */
function noteActed(termId: string): void {
    actedOn.add(termId)
    lastActAt.set(termId, Date.now())
}

let dataSubscribed = false
/** init() counts the launch view once, even if it runs twice (StrictMode in dev). */
let launchViewCounted = false

/**
 * Count one opening of a main view. The ONLY place `view.open` is tracked:
 * the subscriber at the bottom of this file calls it on every change of
 * `view`, and init() on a launch that keeps the default view. Calling it
 * from individual actions is how six paths into Terminal went uncounted.
 */
function trackViewOpen(view: MainView): void {
    trackIfAllowed(`view.open:${view}`)
}
// Bumped on stop / new run; the async runner aborts when its token goes stale.
let pipelineToken = 0
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const MRU_KEY = "devdeck.projectMru"

/** Load the persisted project MRU list (best-effort — [] on any failure). */
function loadMru(): string[] {
    try {
        const raw = localStorage.getItem(MRU_KEY)
        const parsed: unknown = raw ? JSON.parse(raw) : []
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []
    } catch {
        return []
    }
}

function isAgentId(agentId: string): boolean {
    return !!agentId && agentId !== SHELL
}

function badgeFor(agentId: string): string {
    if (!isAgentId(agentId)) return ""
    return useSettings.getState().agentById(agentId)?.badge ?? agentId.toUpperCase()
}

/**
 * Keep only tabs whose persisted `root` is a real layout tree.
 *
 * One tab written by an older schema (or truncated mid-write) used to throw out
 * of `init()` on the `collectLeaves` walk. `init()` is called bare from App's
 * mount effect and there is no `unhandledrejection` handler, so the throw was
 * swallowed, `set()` never ran, and the store kept its module-load defaults -
 * which `beforeunload -> flush()` then wrote over the real workspace. Dropping
 * one tab loses one tab; letting it throw lost everything.
 */
function validateTabs(raw: Record<string, Tab[]> | undefined): Record<string, Tab[]> {
    const out: Record<string, Tab[]> = {}
    for (const [projectId, tabs] of Object.entries(raw ?? {})) {
        if (!Array.isArray(tabs)) continue
        const kept = tabs.filter((t) => t && typeof t === "object" && isLayoutNode(t.root))
        if (kept.length !== tabs.length) {
            console.warn(
                "[store] dropped %d tab(s) with an unreadable layout in project %s",
                tabs.length - kept.length,
                projectId
            )
        }
        if (kept.length) out[projectId] = kept
    }
    return out
}

/** A copy of `rec` without `key`, or `rec` itself when the key was not there. */
function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
    if (!(key in rec)) return rec
    const next = { ...rec }
    delete next[key]
    return next
}

// Includes "tasks", which D1 demoted out of DECK_VIEWS: a demoted view is still
// a real view - reachable from More and the palette - and workspace.json may
// already hold it for a project. Only a view that no longer EXISTS is dropped
// here (see `sanitizeViews`).
export const MAIN_VIEWS: readonly MainView[] = ["mission", "tasks", "terminal", "editor", "browser"]

const isMainView = (v: unknown): v is MainView =>
    typeof v === "string" && (MAIN_VIEWS as readonly string[]).includes(v)

/**
 * Read a persisted view map, dropping anything that is not a view this build
 * knows. workspace.json outlives the build that wrote it: a view removed in a
 * later version would otherwise restore as a name no `.deck-view` matches, and
 * the stage would come up blank with nothing to click.
 */
const sanitizeViews = (raw: unknown): Record<string, MainView> => {
    const out: Record<string, MainView> = {}
    if (raw && typeof raw === "object") {
        for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
            if (isMainView(v)) out[id] = v
        }
    }
    return out
}

/**
 * Record the view a project is now looking at. Called wherever `view` is set —
 * recording on write rather than on leave, so a path that changes project and
 * view in one `set()` (jumping to a session in another project) still leaves
 * the project it left behind remembering where it was.
 */
const rememberView = (
    s: Pick<AppState, "viewByProject" | "activeId">,
    view: MainView,
    projectId: string | null = s.activeId
): Record<string, MainView> =>
    projectId ? { ...s.viewByProject, [projectId]: view } : s.viewByProject

/**
 * Which view a project opens on.
 *
 * A project DevDeck has recorded a view for returns to it — that is the whole
 * of the remembering feature and it is untouched. A project with NO recorded
 * view lands on Terminal, and deliberately not on the global `view`: the
 * fresh-install default is `mission`, so opening your first folder used to
 * drop you on the supervision screen with nothing to supervise. Terminal is
 * `CommandLauncher`, the only screen that answers all three of a stranger's
 * questions — what is this for, what do I press, what could go wrong.
 *
 * The global `view` is not a parameter because it is not consulted: keeping it
 * in the signature would document a branch that does not exist. This changes
 * first contact only.
 */
export const resolveViewFor = (projectId: string, s: Pick<AppState, "viewByProject">): MainView =>
    s.viewByProject[projectId] ?? "terminal"

/**
 * The view to sit on after a path that ADDS a project rather than switching to
 * one.
 *
 * `addProject`/`addProjectByPath` take `activeId` straight from main's reply
 * and never touched `view`, so the landing rule at the switch seam missed the
 * one case it exists for: the first folder a stranger opens.
 *
 * The view only moves when the active project actually moved. Both callers
 * resolve with the store unchanged when the folder dialog is cancelled or the
 * path is already open as the active project, and neither of those may pull
 * the stage out from under someone.
 */
const viewAfterAdd = (
    s: Pick<AppState, "viewByProject" | "activeId" | "view">,
    store: { activeId: string | null }
): MainView =>
    store.activeId && store.activeId !== s.activeId ? resolveViewFor(store.activeId, s) : s.view

/** A copy of a runtime card flag map without `id`; the same object when `id` is absent, so no-op sets stay no-ops. */
function without(m: Record<string, true>, id: string): Record<string, true> {
    if (!m[id]) return m
    const next = { ...m }
    delete next[id]
    return next
}

/** Why main refused a desktop answer, in the words the toast uses. */
const ANSWER_REFUSED: Record<string, string> = {
    unknown: "that prompt is no longer on screen.",
    consumed: "it was already answered.",
    "not-an-option": "that is not one of the offered answers.",
    "moved-on": "the terminal moved on. Check it before answering again.",
    pasting: "a paste is still going in. Answer again when it finishes.",
    "wrong-session": "that answer belongs to a different session.",
    "not-running": "its process is no longer running.",
    exited: "the agent has exited, so there is no prompt to answer.",
    // The probe could not tell (a WSL pane, a helper timeout): refused, but
    // nothing is recorded - the agent may well be asking.
    unverified: "DevDeck couldn't confirm the agent is running. Answer in the terminal."
}

/**
 * Why main refused the Browser's feedback hand-over, as the toast's clause:
 * lower case, no trailing period, no "nothing was sent" (the toast's own
 * "Not sent to X -" says that once).
 */
export const FEEDBACK_REFUSED: Record<string, string> = {
    exited: "the agent has exited",
    unverified: "DevDeck couldn't confirm an agent is running there",
    pasting: "a paste is still going in: send again when it finishes",
    "not-running": "its process is no longer running",
    "prompt-waiting": "a permission prompt is waiting: answer it first",
    "no-file": "the feedback file could not be written in the project",
    "not-ignored": "the feedback folder's .gitignore could not be written",
    invalid: "there was nothing to send"
}

/** Sessions with an Approve / Deny on its way to main (respondApproval). */
const answering = new Set<string>()

export const useStore = create<AppState>((set, get) => {
    // No save may run until `init()` has applied whatever workspace.json holds
    // (or confirmed there is none, on a fresh install). Same guard as
    // settings.ts' `loaded`, and for the same reason: `beforeunload -> flush()`
    // calls writeNow() unconditionally, so without this, closing the window
    // during the load round-trip - or after a load that failed - writes the
    // module-load defaults over a real workspace. No click required.
    let loaded = false
    /** Board cards with a dispatch in flight, each with the token of the call that owns it. */
    const dispatching = new Map<string, object>()
    /** Cards a drop into Doing is auto-starting, from the drop until its dispatch returns. */
    const autoStarting = new Set<string>()
    /**
     * Sessions main reported as never having had a process (`started: false` on
     * pty:exit — the cwd/shell guard fires before anything is spawned).
     *
     * Module-level rather than store state on purpose: it is persistence
     * bookkeeping, nothing renders from it, and putting it in the store would
     * make every failed spawn a re-render for no visible change. Ids leave the
     * set the moment any byte arrives at that id (see onPtyData), so a restart
     * that succeeds restores the tab's right to be saved.
     */
    const neverStarted = new Set<string>()
    /**
     * Panes whose pty was asked for this run (noteSpawnAttempt). Memory only,
     * deliberately: after a restart no pane has a process until it spawns, and
     * "it has a tab and no recorded exit" is not the same as "it is running".
     */
    const spawnedThisRun = new Set<string>()
    /**
     * Every pane recorded or adopted as a dev-server pane this run. Saved
     * without its command even after a later Start replaced it in
     * devServerTerm: it is still in its tab, and a restore must not re-run it.
     */
    const devPanesThisRun = new Set<string>()
    /**
     * The subset of devPanesThisRun that startDevServer created itself. Only
     * these are left out of the saved layout; a user's own tab that Start
     * adopted keeps its place and is saved (without its command) as a shell.
     */
    const devPanesSpawned = new Set<string>()
    const recordDevPane = (projectId: string, termId: string): void => {
        devPanesThisRun.add(termId)
        if (get().devServerTerm[projectId] !== termId)
            set((s) => ({ devServerTerm: { ...s.devServerTerm, [projectId]: termId } }))
    }
    // Debounced disk persistence - coalesces bursts (e.g. composer keystrokes).
    let persistTimer: ReturnType<typeof setTimeout> | null = null
    // Card activity has its own, much longer timer: main pushes every 2 s while
    // an agent works, and each write is a whole-workspace fsync on main's
    // thread. Armed by the first push and not re-armed by later ones (a plain
    // debounce would never fire under a steady push). A tally lost to a crash
    // is rebuilt from the transcript on the next launch.
    let activityTimer: ReturnType<typeof setTimeout> | null = null
    const writeNow = (): void => {
        // Any write carries the latest activity, so a pending activity write is moot.
        if (activityTimer) {
            clearTimeout(activityTimer)
            activityTimer = null
        }
        if (!loaded) return
        const s = get()
        window.api.workspace.save({
            termAgents: s.termAgents,
            // The Browser's dev-server pane comes back as a plain shell: a
            // restart must not re-run a dev script nobody clicked Start for.
            termInit: withoutDevServerInit(s.termInit, devPanesThisRun),
            termCwd: s.termCwd,
            termNames: s.termNames,
            termShells: s.termShells,
            termModels: s.termModels,
            // A tab that never held a process is not saved: restoring it would
            // retry the same doomed spawn on the next launch. Dead-but-ran tabs
            // ARE saved - restoring the arrangement is the feature.
            tabsByProject: Object.fromEntries(
                Object.entries(s.tabsByProject).map(([pid, tabs]) => [
                    pid,
                    // A dev-server pane is transient and saved without its
                    // command, so it would restore as a plain shell still titled
                    // "dev server N". Not restored at all: Start brings it back.
                    pruneNeverStarted(tabs, new Set([...neverStarted, ...devPanesSpawned]))
                ])
            ),
            activeTabByProject: s.activeTabByProject,
            activePaneByProject: s.activePaneByProject,
            composerDrafts: s.composerDrafts,
            view: s.view,
            viewByProject: s.viewByProject,
            // The Live board is a place you visit, not a layout to relaunch
            // into: save the layout it replaced.
            termLayout: s.termLayout === "overview" ? layoutBeforeLiveBoard : s.termLayout,
            boardTasks: s.boardTasks,
            boardPrefs: s.boardPrefs,
            browserState: s.browserState
        } satisfies Persisted)
    }
    const persist = (): void => {
        if (persistTimer) clearTimeout(persistTimer)
        persistTimer = setTimeout(writeNow, 300)
    }
    const persistActivity = (): void => {
        if (!activityTimer) activityTimer = setTimeout(writeNow, ACTIVITY_PERSIST_MS)
    }

    /**
     * The directory a session's git evidence is read against.
     *
     * `captureBaseline` and the idle-timer evidence read MUST resolve the SAME
     * directory, through this one expression. The two produce path sets that are
     * compared against each other, so a baseline taken in the project root and a
     * status read taken in a worktree compare nothing meaningful: every path
     * would look new, and the card would move on no evidence at all.
     *
     * `||`, not `??`: an empty-string termCwd entry falls through to the project
     * path, the same way logUsageStart resolves the same session. The activeId
     * fallback came from releaseHold and is kept deliberately: a dispatch
     * into a project whose panes are not yet registered in tabsByProject would
     * otherwise resolve no directory at all.
     *
     * Known and not engineered around: this reads live store state at call time,
     * so editing a project's path between a session's launch and a later
     * evidence read would still resolve two different directories. Pre-existing,
     * vanishingly rare, and the cost of guarding it (pinning a directory per
     * session) is not worth paying - but written down so it is not rediscovered.
     */
    const sessionCwd = (termId: string): string =>
        get().termCwd[termId] ||
        get().projects.find((p) => p.id === (get().projectIdOfTerm(termId) ?? get().activeId))
            ?.path ||
        ""

    /**
     * One agent session has just started running.
     *
     * Both facts every launch path needs, in one call, because the second one
     * was missing from four of the five.
     *
     * `markLaunched` measures silence. `ensureBaseline` records the dirty set
     * this session INHERITED, and without it `newPathsSince` has no baseline to
     * compare against — which it honestly reports as no evidence, so
     * `buildOwnership` yields no files and Mission's IN-FLIGHT CHANGES section
     * hides itself entirely. The capture used to live only on the two
     * card-lifecycle sites, justified by a baseline "nothing could ever
     * consult"; `buildOwnership` consults every agent session's baseline now,
     * so what that narrowing actually bought was silence on the launch path
     * everyone uses. qa watched six deck-launched agents in one working tree,
     * two of which created a file after all six had started, and Mission
     * reported nothing through three polls over 40 seconds.
     *
     * `captureBaseline` stays where it was, on the dispatch and the drag back
     * into `doing`: those OVERWRITE, because they are a statement about what
     * should stop counting. A launch only ever fills a gap — see ensureBaseline.
     */
    const beginAgentSession = (termId: string): void => {
        markLaunched(termId)
        ensureBaseline(termId, sessionCwd(termId))
    }

    /**
     * Is a DECLARED hand-over standing on this session, unanswered?
     *
     * The whole content of "a declared signal outranks an inferred one" is this
     * predicate, and it is scoped on purpose:
     *
     *  - **Only the two hand-over states hold.** `attention` and `waiting` are
     *    statements that the session is done and it is your move. DevDeck's own
     *    reading of the same fact is a guess from the same session's bytes, and
     *    where the two disagree the statement wins. A declared `working` holds
     *    NOTHING: it says a turn started, not how it ends, and freezing the
     *    inference on it would invent the one failure this feature could add -
     *    a session whose CLI declares the start of every turn and the end of
     *    none, reading WORKING for the rest of its life. The competitive
     *    review's own ruling: a hooked session that goes quiet with no event
     *    falls back to the screen classifier, not to silence.
     *  - **An ACT spends it**, through the Set the codebase already has. `actedOn`
     *    is set by every write to a pty on the user's behalf and by a keystroke
     *    the user types themselves, so answering a declared question hands the
     *    session straight back to the inference. Reading `actedOn` here rather
     *    than deleting the record is what keeps a keystroke free of a render
     *    (see `notePaneInput`), and it keeps the record itself readable
     *    afterwards - "the agent asked this, and you answered it" is a true
     *    sentence a surface may want.
     *  - **A newer declaration replaces it**, because `noteDeclared` overwrites.
     */
    const declaredHold = (termId: string): boolean => {
        const d = get().declared[termId]
        if (!d || (d.state !== "attention" && d.state !== "waiting")) return false
        return !actedOn.has(termId)
    }

    /** Drop a session's declaration record. See the invariant in `setStatus`. */
    const clearDeclared = (termId: string): void => {
        if (!get().declared[termId]) return
        set((s) => ({ declared: omit(s.declared, termId) }))
    }

    const setStatus = (termId: string, status: AgentStatus, source: SignalSource = "inferred"): void => {
        // An inferred write may not speak over an unanswered declaration. This
        // is the ONE gate: putting it at the single site every classification
        // goes through is why a new inference site cannot be added that forgets
        // it - the same argument as the one gate in `onPtyData`.
        if (source === "inferred" && declaredHold(termId)) return
        // Nor may silence end a turn the agent said its helpers will resume.
        // Only `waiting`: output is still work, and a question still a question.
        if (source === "inferred" && status === "waiting" && get().awaitsHelpers(termId)) return
        // Reaching here on an inferred write means any declaration is SPENT -
        // the user answered it - so DevDeck's own reading is now the freshest
        // thing known about this session and the record goes with the status it
        // described. THE INVARIANT: `declared[id]` is the provenance of
        // `agentStatus[id]`, or it is absent. A stale record would label an
        // inferred state as one the agent stated, which is the one thing this
        // whole feature exists to keep apart.
        //
        // It also has to happen HERE rather than in the bell branch, and that
        // was a real ordering defect: the bell clears `actedOn` first (a new
        // question is unanswered, whatever we sent the last one), which re-armed
        // `declaredHold` and made the branch's own `setStatus` refuse the
        // attention it had just decided to raise. Pinned by "still lets a bell
        // through once the user has answered the declaration".
        const dropDeclared = source === "inferred" && !!get().declared[termId]
        if (get().agentStatus[termId] === status) {
            if (dropDeclared) set((s) => ({ declared: omit(s.declared, termId) }))
            return
        }
        // Stamp / clear when a session enters or leaves a wants-you state.
        if (status === "waiting" || status === "attention") {
            if (!pendingSince.has(termId)) pendingSince.set(termId, Date.now())
        } else {
            pendingSince.delete(termId)
        }
        // A hand-back is a fresh, un-acted event, exactly as a fresh bell is
        // (the bell branch in the pty handler clears the same Set for the same
        // reason). Without this the gate below would be open on every session
        // the user has ever typed into or sent a prompt to - which is most of
        // them - and the glance blip would survive on the common path.
        if (status === "waiting") {
            actedOn.delete(termId)
            spokeSinceHandback.delete(termId)
            // The screen this session handed back on. Everything that arrives
            // afterwards is measured against it - see paneEcho.ts, and the
            // remount cases in tests/visibilityGate.test.ts.
            screenAt.set(termId, getFullTail(termId, ECHO_LINES))
        }
        // A transition is news, so it is unseen - except when it happened in
        // front of you. `ack` only runs when you NAVIGATE to a pane, so without
        // this the count keeps counting an agent that finished its turn while
        // you sat there watching it do so. Note what this does NOT do: the
        // status is recorded either way. Visibility gates the acknowledgement,
        // never the classification (M4).
        const seenNow = status === "waiting" && isVisible(termId)
        set((s) => ({
            agentStatus: { ...s.agentStatus, [termId]: status },
            seen: seenNow ? { ...s.seen, [termId]: true as const } : omit(s.seen, termId),
            declared: dropDeclared ? omit(s.declared, termId) : s.declared
        }))
    }

    /** Mark a session acknowledged without touching what it is. */
    const markSeen = (termId?: string): void => {
        if (!termId) return
        set((s) => (s.seen[termId] ? s : { seen: { ...s.seen, [termId]: true as const } }))
    }

    /**
     * You have arrived at this pane: acknowledge it, and change nothing about
     * what it is.
     *
     * The status rewrite this used to do (`attention`/`waiting` -> `idle`) was
     * the acknowledgement axis' own job done twice, destructively. `seen`
     * already stops a finished turn counting, and it is read by the count and
     * by one CSS class - so the rewrite bought nothing and cost the state:
     * switching to the Terminal view acks whatever pane happens to be active
     * there, which turned a genuinely waiting agent into an idle one, dropped
     * the wants-you count from 2 to 1, and left a tile reading QUIET (or, after
     * the pane's first redraw byte, WORKING) directly above the agent's own
     * "Ready for review". qa saw the same thing after Ctrl+Shift+J: the key it
     * jumped to read `status-idle` rather than waiting-and-seen.
     *
     * `pendingSince` is still dropped - that map only orders "jump to the agent
     * waiting longest", and `jumpToPending` skips acknowledged sessions now, so
     * the chord still advances instead of returning to the pane you just left.
     */
    const ack = (termId?: string): void => {
        if (!termId || !isAgentId(get().agentOf(termId))) return
        pendingSince.delete(termId)
        set((s) => ({
            lastAgentTermId: termId,
            seen: { ...s.seen, [termId]: true as const },
            // Acknowledging a session clears its pending notification.
            notifications: s.notifications.filter((n) => n.termId !== termId)
        }))
    }

    const isVisible = (termId: string): boolean => {
        // "Looking at this pane" requires the window to be focused too — otherwise
        // an agent finishing while you've alt-tabbed away would be silently marked
        // idle instead of raising a waiting/attention signal.
        if (typeof document !== "undefined" && !document.hasFocus()) return false
        const s = get()
        return s.view === "terminal" && !!s.activeId && s.activePaneByProject[s.activeId] === termId
    }

    const labelForTerm = (termId: string): string => {
        const s = get()
        for (const [pid, tabs] of Object.entries(s.tabsByProject)) {
            const tab = tabs.find((t) => hasLeaf(t.root, termId))
            if (tab) {
                const project = s.projects.find((p) => p.id === pid)
                // The pane's own name, not the tab's, so two agents in one tab
                // never read as the same session.
                return `${paneLabelIn(s, termId, tab, project?.path ?? "")} · ${project?.name ?? "-"}`
            }
        }
        return "agent session"
    }

    // A short audible beep via Web Audio (no asset).
    const beep = (): void => {
        try {
            const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
            const ctx = new Ctx()
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.connect(gain)
            gain.connect(ctx.destination)
            osc.frequency.value = 660
            gain.gain.value = 0.05
            osc.start()
            osc.stop(ctx.currentTime + 0.12)
            setTimeout(() => void ctx.close(), 300)
        } catch {
            /* audio unavailable - ignore */
        }
    }

    /**
     * The one sentence the loud tier says about one bell.
     *
     * Built here and read by every surface that repeats it - the ⚑ inbox entry
     * and the desktop notification. Those two used to compose the same string
     * independently, which is what makes a notification a SECOND source of
     * truth about who wants you rather than a second channel for the first: two
     * statements of one fact, drifting the moment either is edited.
     */
    // "needs you": the words the tile, the deck key, the bar and Mission's
    // sentence already use for this state (12-30 item 1 unified those four).
    const attentionText = (termId: string): string => `${labelForTerm(termId)} needs you`

    /**
     * Fire a desktop notification / sound when an agent needs attention, per
     * settings. The scope is deliberately unchanged: the LOUD tier only (a
     * bell — how an agent blocked on a question announces itself), only on a
     * NEW question, and only when the session's pane is not the one in front of
     * you — see the call site's own comment, and `notifyWaiting` for why the
     * soft tier has no desktop notification at all.
     *
     * THE DESKTOP HALF IS RAISED FROM MAIN. It used to be `new Notification()`
     * right here, and that had never delivered anything: `applySecurity()`'s
     * `setPermissionCheckHandler(() => false)` denies renderer notifications,
     * and Chromium answers a denied notification by constructing the object and
     * dropping it silently, so the `try/catch` this leaned on was the one signal
     * that cannot fire. Measured 2026-09-10 — `Notification.permission` reads
     * `denied` and the constructor does not throw. main/notify.ts carries the
     * measurement, and the reason the fix is not an exemption from that handler.
     *
     * The state that comes back is stored: an attempt that main could not make
     * is how Settings learns to stop claiming this works.
     */
    const notifyAttention = (termId: string): void => {
        const cfg = useSettings.getState().notifications
        if (cfg.desktop) {
            window.api.notify
                .attention({ termId, body: attentionText(termId) })
                .then((st) => set({ notifyState: st }))
                .catch(() =>
                    // The channel itself failed. That is not something the
                    // user's OS did, so it is reported as what it is rather
                    // than as a refusal — but it is reported: a delivery we
                    // cannot even attempt must not leave the toggle reading on.
                    set({
                        notifyState: {
                            supported: false,
                            error: "DevDeck could not hand the notification to Windows"
                        }
                    })
                )
        }
        if (cfg.sound) beep()
    }

    // Soft signal when an agent finishes a turn and is waiting on you (no bell).
    // Inside the window the deck-key ring + inbox count carry it, plus an
    // optional beep. When the window is NOT focused, the user has left - and an
    // agent that is done would otherwise never reach them - so it also raises
    // one desktop notification per session per absence (waitingNotice.ts).
    const waitingNotices = new WaitingNotices()
    let waitingFocusHooked = false
    const notifyWaiting = (termId: string, quiet?: { helpers: string[]; body: string }): void => {
        const cfg = useSettings.getState().notifications
        if (cfg.waitingSound) beep()
        if (typeof window === "undefined" || typeof document === "undefined") return
        if (!waitingFocusHooked && typeof window.addEventListener === "function") {
            window.addEventListener("focus", () => waitingNotices.reset())
            waitingFocusHooked = true
        }
        // `quiet`: helpers DevDeck stopped believing in. They count as running,
        // so this notice does not use up the one for a finish that still comes.
        const running = [
            ...(quiet?.helpers ?? []),
            ...(get().isHooked(termId) ? runningTasks(get().hooked[termId]) : [])
        ]
        if (!waitingNotices.shouldNotify(termId, !!cfg.waitingDesktop, document.hasFocus(), running)) return
        window.api.notify
            ?.attention({ termId, body: quiet?.body ?? waitingText(labelForTerm(termId), running.length) })
            .then((st) => set({ notifyState: st }))
            .catch(() => undefined)
    }

    /**
     * One question announced, on every channel that announces one.
     *
     * Extracted when the declared signal arrived, because there are now TWO
     * things that can raise a question - a bell DevDeck read off the screen and
     * a hook the agent posted - and the notification fix of 2026-09-10
     * established the rule that a second channel reads the same fact from one
     * builder. Two call sites composing the same three effects independently is
     * how they drift: one grows a guard, the other does not, and the desktop
     * toast starts disagreeing with the inbox about who wants you.
     *
     * `visible` gates the ANNOUNCEMENT and never the classification (M4) - the
     * caller has already recorded what the session is.
     */
    const raiseAttention = (termId: string, visible: boolean): void => {
        if (visible) return
        pushNotification(termId)
        pushActivity("attention", termId)
        notifyAttention(termId)
    }

    const pushNotification = (termId: string): void => {
        if (get().notifications.some((n) => n.termId === termId)) return
        set((s) => ({
            notifications: [
                ...s.notifications,
                { id: newId(), termId, text: attentionText(termId) }
            ]
        }))
    }

    const pushActivity = (kind: ActivityKind, termId: string, label?: string): void => {
        set((s) => ({
            activity: [
                { id: newId(), ts: Date.now(), termId, label: label ?? labelForTerm(termId), kind },
                ...s.activity
            ].slice(0, 200)
        }))
    }

    // Sessions with an evidence read out right now — see the guard in the idle
    // timer below. Cleared by the read itself, and by forget() for the case
    // where a pane closes while its read is in flight.
    const evidenceInFlight = new Set<string>()

    /**
     * Callbacks waiting for a session's first byte, keyed by termId.
     *
     * Readiness was always observable and never observed: `onPtyData` below
     * already sees the first byte of every session. Five call sites instead
     * slept 2800 ms and typed blind, and `pty.input` -> `writePty` drops a write
     * to a session that is not live yet **silently** — so a slow CLI boot lost
     * the prompt with no trace, while the card that prompt was for had already
     * been marked dispatched, given a cost window, and appended to a ledger that
     * ships no way to retract a line.
     */
    const readyWaiters = new Map<string, Set<(replay: boolean) => void>>()

    /**
     * Rolling tail of each session's LIVE output (never a replay), with a running
     * byte total so a caller can ask "what arrived since I looked" - a short
     * answer to a dialog must not be read together with the dialog it answers.
     */
    const liveTails = new Map<string, { text: string; total: number }>()

    /**
     * Dialogs seen while a typed prompt waits, keyed by termId. `from` is the
     * live byte total when the wait began, so only output from the wait itself
     * is judged; `gate` latches the first dialog seen, because a dialog that was
     * answered (or declined) before the settle is still a reason not to type.
     */
    const gateWatches = new Map<string, Set<{ from: number; gate: PromptGate }>>()

    /**
     * Callbacks to run when a session closes or its process exits, so a wait on
     * it ends now instead of at its deadline (and does not report on a pane the
     * user deliberately closed).
     */
    const goneWaiters = new Map<string, Set<() => void>>()

    const addTo = <T,>(m: Map<string, Set<T>>, id: string, v: T): void => {
        const set = m.get(id)
        if (set) set.add(v)
        else m.set(id, new Set([v]))
    }
    const removeFrom = <T,>(m: Map<string, Set<T>>, id: string, v: T): void => {
        const set = m.get(id)
        if (!set) return
        set.delete(v)
        if (set.size === 0) m.delete(id)
    }
    const abortWaits = (termId: string): void => {
        const set = goneWaiters.get(termId)
        goneWaiters.delete(termId)
        if (set) for (const fn of [...set]) fn()
    }

    /** One-shot launch lines (see `takeLaunchCommand`). */
    const launchLines = new Map<string, string>()

    /**
     * Resolve once this session looks ready for a prompt: its first byte, then a
     * short quiet settle (the CLI has finished painting).
     *
     * `false` means no byte arrived before the deadline. The old 2800 ms lives on
     * as that deadline rather than as the plan — an agent CLI that prints nothing
     * at all before it is ready must not be reported as failed, so the settle is
     * a lower bound and the caller is expected to send anyway and warn. Never
     * silently drop.
     */
    const whenReady = (
        termId: string,
        opts?: { settleMs?: number; timeoutMs?: number; liveOnly?: boolean }
    ): Promise<boolean> => {
        const settleMs = opts?.settleMs ?? 300
        const timeoutMs = opts?.timeoutMs ?? 2800
        return new Promise((resolve) => {
            let sawByte = false
            let settle: ReturnType<typeof setTimeout> | undefined
            const finish = (ok: boolean): void => {
                clearTimeout(deadline)
                if (settle) clearTimeout(settle)
                removeFrom(readyWaiters, termId, onByte)
                removeFrom(goneWaiters, termId, onGone)
                resolve(ok)
            }
            // The session is gone: nothing will ever arrive, so stop waiting now.
            const onGone = (): void => finish(false)
            const onByte = (replay: boolean): void => {
                // A resent transcript is not the CLI speaking now.
                if (replay && opts?.liveOnly) return
                sawByte = true
                if (settle) clearTimeout(settle)
                settle = setTimeout(() => finish(true), settleMs)
            }
            const deadline = setTimeout(() => {
                if (sawByte) {
                    // It spoke and never stopped — a CLI that streams continuously
                    // is ready, not absent.
                    finish(true)
                    return
                }
                // Nothing arrived through the stream, but the session may have
                // printed before this promise existed (a re-attach, or a spawn
                // that beat the subscription). Ask main once, on the failure
                // path only, rather than reporting a false negative.
                try {
                    window.api.pty
                        .buffer(termId)
                        .then((b) => finish(b.buffer.length > 0))
                        .catch(() => finish(false))
                } catch {
                    // A torn-down preload bridge throws SYNCHRONOUSLY, so there is
                    // no promise to catch on - and an unhandled throw in a timer
                    // would leave this promise pending forever.
                    finish(false)
                }
            }, timeoutMs)
            addTo(readyWaiters, termId, onByte)
            addTo(goneWaiters, termId, onGone)
        })
    }

    /**
     * Arrange for a pane `newTab` just created to start its agent with `prompt`
     * as the launch argument (`claude '<task>'`).
     *
     * Call it synchronously after `newTab`: the pane spawns on its first frame,
     * and the line is read once, then (`takeLaunchCommand`).
     *
     * - "launched": the prompt is on the launch line.
     * - "withheld": a CLI known to take a prompt argument, but this shell cannot
     *   carry this prompt. The agent starts bare and NOTHING is typed: the typed
     *   path cannot see a trust dialog that paints late, and for these CLIs that
     *   race is not accepted (R2). The caller says so.
     * - "typed": a CLI not known to take one (or a command overridden away from
     *   its preset's); the caller types it (`promptWhenReady`).
     */
    const launchWithPrompt = (termId: string, prompt: string): "launched" | "withheld" | "typed" => {
        const agentId = get().termAgents[termId]
        const preset = isAgentId(agentId) ? useSettings.getState().agentById(agentId) : undefined
        const cmd = get().termInit[termId]
        if (!preset || !cmd || cmd.trim() !== preset.command.trim() || !acceptsPromptArg(preset)) return "typed"
        const settings = useSettings.getState()
        const shell = settings.resolveShell(get().termShells[termId] ?? settings.terminal.shell)
        const line = withInitialPrompt(cmd, prompt, launchShellOf(shell?.file))
        if (!line) return "withheld"
        launchLines.set(termId, line)
        return "launched"
    }

    /** The feed entry for a "withheld" launch: the agent runs, the prompt did not go. */
    const reportWithheld = (termId: string, what: string, retry: string): void =>
        pushActivity("attention", termId, `${what} was not sent — this shell cannot carry it to the agent; ${retry}`)

    /**
     * How a typed prompt ended: written once the session settled ("sent"),
     * written after a silent deadline ("late"), withheld because the agent was
     * showing a dialog ("held"), or abandoned because the session closed or
     * exited during the wait ("gone" - nothing reported, nothing to point at).
     */
    type PromptOutcome = "sent" | "late" | "held" | "gone"

    /**
     * Wait for the session, then type `text` as its prompt - the fallback for
     * when the prompt cannot travel as the launch argument (`launchWithPrompt`).
     *
     * Fails closed. A trust or approval dialog seen at any point in the wait
     * means nothing is typed: an agent shell's first bytes are the SHELL's, so a
     * settle can land before the agent paints its dialog, and after a "No, exit"
     * the prompt would go to the shell as a command. Holding until the dialog
     * looks answered was tried and could not tell those apart, so the task is
     * withheld and the user told what to do (`retry`).
     *
     * On a silent deadline the prompt still goes (losing work over a CLI that
     * boots quietly is worse), and the activity feed says so.
     */
    const promptWhenReady = async (
        termId: string,
        text: string,
        opts: { encode?: (text: string) => string; what: string; retry: string }
    ): Promise<PromptOutcome> => {
        let gone = false
        const onGone = (): void => {
            gone = true
        }
        const watch: { from: number; gate: PromptGate } = {
            from: liveTails.get(termId)?.total ?? 0,
            gate: "other"
        }
        addTo(goneWaiters, termId, onGone)
        addTo(gateWatches, termId, watch)
        try {
            const ready = await whenReady(termId, { settleMs: PROMPT_SETTLE_MS, liveOnly: true })
            if (gone) return "gone"
            if (watch.gate === "other" && (liveTails.get(termId)?.total ?? 0) === watch.from) {
                // Nothing came through the stream: whatever the session printed
                // beat this wait, so read it from main before deciding.
                try {
                    const b = await window.api.pty.buffer(termId)
                    watch.gate = promptGate(b.buffer.slice(-TAIL_BYTES))
                } catch {
                    /* no buffer to read: judged on the stream alone */
                }
                if (gone) return "gone"
            }
            if (watch.gate !== "other") {
                pushActivity(
                    "attention",
                    termId,
                    `the agent asked for approval first — ${opts.what} was not sent; ${opts.retry}`
                )
                return "held"
            }
            if (!ready) {
                pushActivity(
                    "attention",
                    termId,
                    "printed nothing before the prompt was sent — it may not have been received"
                )
            }
            writePty(termId, opts.encode ? opts.encode(text) : text + "\r")
            return ready ? "sent" : "late"
        } finally {
            removeFrom(goneWaiters, termId, onGone)
            removeFrom(gateWatches, termId, watch)
        }
    }

    /**
     * `replay` is main's own answer to the question this handler kept getting
     * wrong: were these bytes just printed, or are they a transcript being
     * resent so a remounted pane has something to draw?
     *
     * Three defects have now come out of the renderer INFERRING that - the
     * `WORKING` blip on re-entering a tab, the "output continued" bar being
     * satisfied by a remount, and a bell out of replayed scrollback summoning
     * the user to a question they had already answered. Main knows for a fact
     * (it is the side that resends the buffer, index.ts's `pty:create`), so it
     * now says so, and the renderer stops guessing. A missing flag reads as
     * live, which is the safe direction: it classifies, and classification is
     * self-healing in a way a swallowed bell is not.
     */
    const onPtyData = ({ id, data, replay }: { id: string; data: string; replay?: boolean }): void => {
        // Ahead of everything, including the agent gate: readiness is about the
        // shell having started, and a plain shell tab waits on it too.
        if (!replay) {
            const prev = liveTails.get(id)
            liveTails.set(id, {
                text: ((prev?.text ?? "") + data).slice(-TAIL_BYTES),
                total: (prev?.total ?? 0) + data.length
            })
            const watches = gateWatches.get(id)
            const tail = liveTails.get(id)
            if (watches && tail && data.length) {
                for (const w of watches) {
                    if (w.gate !== "other") continue
                    // Only what arrived since this wait began.
                    const n = Math.min(tail.total - w.from, tail.text.length)
                    if (n > 0) w.gate = promptGate(tail.text.slice(-n))
                }
            }
        }
        const waiting = readyWaiters.get(id)
        if (waiting) for (const w of [...waiting]) w(!!replay)
        // Backstop, ahead of the agent-only gate below: any output at all means
        // this id is alive right now, whether that's an ordinary respawn-in-place
        // or a stale exit event for a session a restart already replaced (I3) -
        // a plain shell has no agent id, so if this ran only for agents a shell
        // pane would keep a "process exited" bar forever with a live pty behind
        // it, and clicking Restart would spawn nothing.
        if (exitCodeOf(id) !== undefined) clearExit(id)

        if (id in get().paneHold) {
            set((s) => {
                const paneHold = { ...s.paneHold }
                delete paneHold[id]
                return { paneHold }
            })
        }
        if (!isAgentId(get().agentOf(id))) return
        // Keep a cleaned tail of this agent's output for the Mission Control
        // peek. The flag goes in with it: the tail takes a replay (it is the
        // only copy after a reload), the silence clock must not, because a
        // replay is not evidence the agent spoke - recordTail's own comment
        // carries the reasoning.
        recordTail(id, data, replay)
        const visible = isVisible(id)
        // M4: visibility gates the NOTIFICATION, never the classification. The
        // bell is a fact about the agent, and letting `!visible` decide whether
        // to record it meant the identical byte sequence from the identical
        // agent produced a notification when you were in your browser and no
        // state change at all when you were on the pane - so no user could
        // reproduce, confirm, or falsify a DevDeck attention claim. Tuning could
        // never fix that; only moving the check could.
        //
        // A REPLAYED chunk cannot ring a bell. A BEL inside replayed scrollback
        // is the record of a bell that already rang - re-entering a tab whose
        // buffer still holds an ANSWERED question flipped `waiting` ->
        // `attention` and summoned the user to an agent they had already
        // answered, which is an attention FALSE POSITIVE on the product's core
        // claim (tests/ptyReplay.test.ts).
        //
        // NOTHING IS LOST BY THIS, and that is the load-bearing half. This
        // handler is subscribed ONCE, app-wide, in `init` below, and main
        // broadcasts every live chunk to the window whether or not a pane is
        // mounted (index.ts's `ptyEvents.on("data")`). So a bell that rings
        // while you are in another tab is classified WHEN IT RINGS; the replay
        // that arrives on re-attach is only ever a second showing of bytes this
        // store has already acted on. The one case where it is not is a
        // renderer RELOAD, and honouring it there would be the worse trade: the
        // whole 256KB scrollback replays at once, every long-answered BEL in the
        // transcript raises a fresh `attention`, and `attention` is terminal -
        // only an act of the user's clears it. That is a permanent nag over
        // agents that are mid-turn, manufactured from a transcript in which an
        // answered bell and an unanswered one are indistinguishable. A reload
        // loses the whole acknowledgement axis (`seen`, `answered`, `actedOn`
        // are all runtime-only), so the honest reading there is "unknown", not
        // "you are needed" - and a live bell after the reload still rings.
        //
        // Skipping the CALL, not just its result, is also what protects a real
        // bell: `hasBell` carries per-session OSC state, main trims its buffer
        // to the next line break with no regard for escape sequences, and a
        // replay that starts or ends mid-OSC would leave that state inverted -
        // manufacturing a bell out of a title-set's terminator, or swallowing
        // the next genuine one as if it terminated an OSC that was never
        // opened. The live stream's state is already correct; the replay must
        // not touch it.
        //
        // A DECLARATION SUPPRESSES THE BRANCH'S EFFECTS, not the call that
        // detects a bell, and the order below is the whole of that distinction.
        //
        // Why the effects are suppressed: two of the three are not status
        // writes at all - `actedOn.delete` re-arms the question and the
        // notification block wakes the user - so letting them run and relying
        // on `setStatus` to refuse would nag over a session whose agent has
        // already stated exactly where it is. Most agent CLIs also ring on
        // FINISHING a turn, and DevDeck's BEL reading cannot tell that ring
        // from a question: it calls both `attention`, the loud tier. A declared
        // `Stop` says which one it was, so the ring must not overrule it.
        //
        // Why the call is NOT suppressed: `hasBell` carries per-session OSC
        // parser state, and it is only correct if it sees every live byte in
        // order. Skipping it for the duration of a hold would leave that state
        // behind the stream - an `ESC ]` opened inside a suppressed chunk, the
        // hold spent, and the next chunk's BEL read as a bell when it was that
        // OSC's terminator. That is the OSC-cut false positive this feature
        // exists to remove, re-manufactured by the fix for it. `replay` still
        // short-circuits ahead of the call, which is deliberate and unchanged -
        // see the paragraph above for why replayed bytes must not touch this
        // state at all.
        const bell = !replay && hasBell(id, data)
        // An agent waiting on its helpers rang for the end of its turn, not for
        // you - unless there is a prompt on its screen to answer.
        if (bell && !declaredHold(id) && (!get().awaitsHelpers(id) || promptOnScreen(id))) {
            const was = get().agentStatus[id]
            // A new question, whatever we sent the last one. Tied to the bell
            // rather than to the status transition on purpose: a second bell on
            // an already-`attention` session is a new question too, and
            // `setStatus` takes no transition for it to hang off.
            actedOn.delete(id)
            // In the same breath, and it has to be here rather than left to
            // `setStatus`: clearing `actedOn` above re-arms `declaredHold`, so
            // a declaration left standing at this point would refuse the very
            // attention this branch has just decided to raise. Semantically the
            // same statement either way - the previous hand-over event is over,
            // this is a new question, and the old record is not the provenance
            // of the new status.
            clearDeclared(id)
            setStatus(id, "attention")
            if (was !== "attention") raiseAttention(id, visible)
            return
        }
        // An attention flag survives the agent's own follow-up output, and the
        // decision no longer reads `visible`.
        //
        // `|| visible` here was the last place where WHERE YOU WERE LOOKING
        // decided a classification. A bell rang, the agent printed one more line
        // - which most of them do immediately - and if you happened to be on
        // that pane the `!` was gone for good: nothing re-raises it, because the
        // bell already fired. Off the pane, the identical bytes kept the flag.
        // Same agent, same output, two different states, and the honest one was
        // the one you were not watching.
        //
        // What ends an attention event instead is an ACT: answering the prompt
        // (a button, the reply box) or typing into the pane yourself. Once the
        // user has sent the session something, the agent speaking again is real
        // evidence it has moved on, so output may then classify it as working.
        //
        // This gate used to read `seen`, which made ARRIVING at the pane the
        // act - and arriving is a glance, not an answer. That is how the
        // original defect survived the fix aimed at it: `ack` no longer rewrote
        // the status, but it still opened this gate, and the pane's own
        // resize-repaint byte walked straight through. qa saw it twice, at a
        // 150ms sample: `status-working`, no `!`, and Mission reading WORKING
        // over a live question. The whole ruling is that acknowledgement dims
        // the nag and never touches the state, so the state's own gate cannot
        // be the thing acknowledgement opens.
        //
        // The asymmetry that keeps `actedOn` out of the visibility trap: a bell
        // clears it (see the branch above), so an unanswered question can never
        // be cleared by output alone, however long you look at it.
        //
        // ONE gate, both hand-over states, one decision, one site - because the
        // reason this defect survived its first fix is that the fix named a
        // single state and left the other one reachable by the same byte. qa
        // watched a `waiting` session read WORKING with a pulsing dot for two to
        // four seconds over the agent's own "Ready for review", and `setStatus`
        // spent the `seen` the glance had just earned on the way through.
        //
        // The evidence bar differs per state and that is deliberate, not a
        // second guard: see `spokeSinceHandback` for why an act is the bar for a
        // question and continued output is the bar for a hand-back. `stalled` is
        // NOT here on purpose - it is not an AgentStatus at all but a derived
        // reading of wall-clock silence (missionTail's isStalled), so a byte
        // legitimately refutes it, and the status underneath a stalled session
        // is `waiting`, which this now covers.
        const st = get().agentStatus[id]
        // Did this chunk put anything on the screen the session was not already
        // showing when it handed back? Only a hand-back asks - `true` for every
        // other state says "not consulted", and computing it lazily is what
        // keeps paneEcho's regex off the chunks of a session that is working.
        // See paneEcho.ts for why a remount's replay and refit-repaint both
        // have to be answerable at all.
        //
        // BOTH DISCRIMINATORS, deliberately, because they cover different
        // chunks and neither subsumes the other. A remount delivers two: the
        // buffer main resends, which only main can identify, and the refit
        // repaint, which is genuinely live pty output - the far end really did
        // write those bytes, because the pane really did resize - and no flag
        // from main could ever say otherwise. The flag is a fact about one
        // chunk; the character comparison is the only thing that can dismiss
        // the other one, and it still carries the bare-glance and layout-switch
        // repaints that arrive with no replay in front of them at all. Dropping
        // either leaves a lane open (tests/ptyReplay.test.ts pins both lanes).
        const news = !replay && (st !== "waiting" || paintsNewText(screenAt.get(id) ?? "", data))
        const handover = !actedOn.has(id) && (st === "attention" || st === "waiting")
        const unactedHandover = handover && !(st === "waiting" && spokeSinceHandback.has(id))
        // `news` narrows ONE lane and no other: an unanswered hand-back, whose
        // evidence bar is continued output, may not be promoted by a chunk that
        // put no characters on the screen. Everything else is untouched -
        // `!handover` covers a session the user has acted on (the first byte
        // back is evidence because they asked for work, whatever it paints) and
        // one that is already `working`.
        if (!unactedHandover) {
            if (!handover || news) setStatus(id, "working")
        }
        // The hand-back keeps its state and banks the chunk: the NEXT one is
        // evidence the turn resumed. Only for `waiting` - letting an unanswered
        // question bank its own follow-up line would put the attention defect
        // straight back, which tests/visibilityGate.test.ts pins. And only a
        // chunk carrying new characters is bankable, or a remount's replay
        // would bank and its repaint would spend, which is the blip itself.
        else if (st === "waiting" && news) spokeSinceHandback.add(id)
        const existing = idleTimers.get(id)
        if (existing) clearTimeout(existing)
        idleTimers.set(
            id,
            setTimeout(
                () => {
                    // Every fresh silence gets its own grace, and `delete`
                    // reports whether there was one to spend. This timer is the
                    // app's own confirmation that the session is quiet, whatever
                    // it is currently classified as, so it is where a banked
                    // chunk expires - otherwise the first glance would spend the
                    // grace and every glance after it would blip.
                    const spoke = spokeSinceHandback.delete(id)
                    const wasWorking = get().agentStatus[id] === "working"
                    if (wasWorking && get().awaitsHelpers(id)) {
                        // Quiet because its helpers are doing the work. The one
                        // thing that quiet can still hide is a prompt no hook
                        // reported, and questions always get through.
                        if (promptOnScreen(id)) {
                            setStatus(id, "attention")
                            raiseAttention(id, isVisible(id))
                        }
                    } else if (wasWorking) {
                        // It has gone quiet. That is true whether or not anyone is
                        // looking, so it is recorded either way - the ternary here
                        // destroyed the state by observing it. Only the soft signal
                        // is withheld from a pane you are already watching.
                        const away = !isVisible(id)
                        setStatus(id, "waiting")
                        if (away) notifyWaiting(id)
                    }
                    // A dispatched card moves to review only on EVIDENCE the
                    // agent produced something - not because it went quiet for a
                    // second. `spoke` is that same evidence for a session that
                    // had ALREADY handed back: it produced a chunk the gate above
                    // deliberately did not reclassify, and has now gone quiet
                    // again. The card rule is "output, then silence", which is
                    // what this timer measures - not the status label - so it
                    // must not be reachable only through the working->waiting
                    // transition. Without this branch, sending a card back to
                    // Doing and letting the agent add one more line leaves it in
                    // Doing for the rest of the session
                    // (tests/cardReview.test.ts).
                    //
                    // NOT for a hooked pane. Its agent says when its turn ends,
                    // and a declared `Stop` files the card (noteDeclared). The
                    // quiet timer is the guess that statement replaces: a test
                    // run is silent for minutes, and silence is not an ending.
                    if ((wasWorking || spoke) && !get().isHooked(id)) void fileCardOnEvidence(id)
                },
                useSettings.getState().agentIdleMs
            )
        )
    }

    /**
     * A dispatched card whose session has produced something and gone quiet
     * moves to review.
     *
     * Unawaited by both callers so the idle timer stays synchronous, and fully
     * caught: failing to move a card must never break a pty handler.
     */
    const fileCardOnEvidence = async (id: string): Promise<void> => {
        try {
            // `find`, not the blanket `map` this replaced: a termId belongs to exactly
            // one dispatched card (dispatchBoardTask stamps it on one), and the
            // re-check below has to name the card it re-checked to mean anything.
            const task = get().boardTasks.find(
                (t) => t.termId === id && t.column === "doing"
            )
            if (!task) return
            // "Quiet with evidence" is also true of "blocked mid-task": an agent that
            // writes three files and then asks `Do you want to proceed? 1. Yes 2. No`
            // is quiet, has real evidence, and is waiting on a keystroke. Filing that
            // as ready for review hands you a half-applied change. detectApproval is
            // the same classifier the Overview's one-click approve uses - pure,
            // renderer-side, and cheaper than the git read it skips, so it goes before
            // the spawn.
            if (detectApproval(getFullTail(id, 16))) return
            // sessionCwd, not termCwd directly: a dispatch with the worktree box off
            // records no termCwd entry at all, and reading termCwd alone stranded every
            // non-isolated card in doing forever.
            const cwd = sessionCwd(id)
            if (!cwd) return
            // One read per session at a time. The spawn is per PAUSE, not per turn - a
            // turn with ten thinking pauses is ten `git status` spawns - and without
            // this a read that outlives the next pause overlaps itself, up to the 8s
            // execFile timeout each. Skipping is free: the next pause reads again.
            if (evidenceInFlight.has(id)) return
            evidenceInFlight.add(id)
            // A finally BLOCK, not a `.finally()` chained onto the call: if `changes`
            // throws SYNCHRONOUSLY (a torn-down preload bridge) there is no promise to
            // chain onto, the add has already happened, and nothing would ever release
            // it - the outer catch swallows the throw and that session is deaf for the
            // rest of its life.
            let files: ChangeFile[]
            try {
                files = await window.api.git.changes(cwd)
            } catch (e) {
                // Remember the failure so the board can say "couldn't check" rather
                // than leaving a card in Doing looking indistinguishable from an agent
                // that simply produced nothing.
                markCheckFailed(id)
                throw e
            } finally {
                evidenceInFlight.delete(id)
            }
            clearCheckFailed(id)
            const paths = files.map((f) => f.path)
            // An UNKNOWN baseline used to be permanent: this read is armed only by
            // onPtyData and runs once per idle expiry, and an agent that has finished
            // emits nothing more - so one transient `git status` failure at the one
            // moment it mattered stranded that card in doing for the rest of the
            // session, silently. Adopt what is dirty NOW as the baseline and let the
            // next pause judge against it: unknown self-heals instead of being
            // terminal. Nothing moves on this pass - these paths are a starting point,
            // not evidence.
            if (!baselineOf(id)) {
                // Only for a session still live: this writes into a module Map that
                // forget() has already cleared if the pane closed while we awaited.
                if (get().termAgents[id]) adoptBaseline(id, paths)
                return
            }
            const fresh = newPathsSince(baselineOf(id), paths)
            if (fresh.length === 0) return
            set((s) => ({
                boardTasks: s.boardTasks.map((t) =>
                    t.id === task.id && t.column === "doing"
                        ? { ...t, column: "review" }
                        : t
                )
            }))
        } catch {
            // Leave the card in doing. "Still working" is the honest reading
            // when we cannot tell.
        }
    }

    /**
     * A hooked card's agent declared `Stop`: Doing -> Review. No file-change
     * evidence is asked for, unlike the quiet path: that evidence exists because
     * silence alone could be a pause, and a stated end of turn is not a pause.
     * A turn that ended on a question in prose is still the user's move, which
     * is what Review means.
     */
    /** An agent pane whose command is Claude Code - the only kind given DevDeck's hooks. */
    const isClaudePane = (termId: string): boolean => {
        const agentId = get().agentOf(termId)
        if (!isAgentId(agentId)) return false
        const cmd = get().termInit[termId] ?? useSettings.getState().agentById(agentId)?.command
        return !!cmd && isClaudeCommand(cmd)
    }

    const fileCardOnStop = (termId: string): void => {
        const task = get().boardTasks.find((t) => t.termId === termId && t.column === "doing")
        if (!task) return
        set((s) => ({
            boardTasks: s.boardTasks.map((t) => (t.id === task.id && t.column === "doing" ? { ...t, column: "review" } : t))
        }))
        persist()
    }

    /**
     * A prompt that appeared after the turn ended and is still unanswered, read
     * off the screen. One already there when it ended (`screenAt`) was answered:
     * the agent went on to finish its turn.
     */
    const promptOnScreen = (termId: string): boolean => {
        if (actedOn.has(termId)) return false
        const asked = detectApproval(getFullTail(termId, 16))
        return !!asked && asked.question !== detectApproval(screenAt.get(termId) ?? "")?.question
    }

    const clearHelperTimer = (termId: string): void => {
        const t = helperTimers.get(termId)
        if (t) clearTimeout(t)
        helperTimers.delete(termId)
    }

    /**
     * (Re)start the clock on a pane that is waiting for its helpers, or stop it
     * when it no longer is. Called on every hook, so each one renews the wait.
     *
     * "Still working" is a claim that needs an end that does not depend on an
     * event arriving: a lost hook would otherwise leave a pane working for ever
     * and the user never told, which is worse than the early notice it replaces.
     */
    const watchHelpers = (termId: string): void => {
        clearHelperTimer(termId)
        const h = get().hooked[termId]
        if (!helpersPending(h)) return
        // Not hooked any more (the listener restarted): no event can arrive.
        const soon = !!h.background?.settling || !get().isHooked(termId)
        const arm = (ms: number): void => {
            helperTimers.set(termId, setTimeout(expire, ms))
        }
        const expire = (): void => {
            helperTimers.delete(termId)
            const quietFor = Date.now() - (getLastAt(termId) ?? 0)
            if (!soon && quietFor < HELPER_SILENCE_MS) return arm(HELPER_SILENCE_MS - quietFor)
            giveUpOnHelpers(termId, !!h.background?.settling)
        }
        arm(soon ? HELPER_SETTLE_MS : HELPER_SILENCE_MS)
    }

    /**
     * The wait is over without the agent saying so. `finished`: its helpers all
     * ended and it did not start again, so the `Stop` that was held back was the
     * real one. Otherwise nobody knows, and the notice says only what was seen.
     */
    const giveUpOnHelpers = (termId: string, finished: boolean): void => {
        const heard = get().isHooked(termId)
        const before = get().hooked[termId]
        const h = releaseHelpers(before)
        set((s) => ({ hooked: { ...s.hooked, [termId]: finished ? { ...h, stops: h.stops + 1 } : h } }))
        if (finished && heard) fileCardOnStop(termId)
        if (get().agentStatus[termId] !== "working") return
        setStatus(termId, "waiting")
        if (!heard || isVisible(termId)) return
        const minutes = Math.round(HELPER_SILENCE_MS / 60_000)
        notifyWaiting(
            termId,
            finished
                ? undefined
                : {
                      helpers: before.background?.helpers ?? [],
                      body: `${labelForTerm(termId)} has been quiet for ${minutes} minutes with helpers running`
                  }
        )
    }

    const forget = (termId: string): void => {
        clearHelperTimer(termId)
        const t = idleTimers.get(termId)
        if (t) clearTimeout(t)
        idleTimers.delete(termId)
        pendingSince.delete(termId)
        actedOn.delete(termId)
        spokeSinceHandback.delete(termId)
        screenAt.delete(termId)
        evidenceInFlight.delete(termId)
        forgetTail(termId)
        liveTails.delete(termId)
        launchLines.delete(termId)
        abortWaits(termId)
        forgetSignals(termId)
        clearExit(termId)
        forgetCarry(termId)
        const closingAgent = get().termAgents[termId] ?? SHELL
        if (isAgentId(closingAgent)) {
            // Before logUsageEnd, which stamps the event this reads its start from.
            recordSessionRun(termId, closingAgent)
            useSettings.getState().logUsageEnd(termId)
        }
        set((s) => {
            const agentStatus = { ...s.agentStatus }
            delete agentStatus[termId]
            const termInit = { ...s.termInit }
            delete termInit[termId]
            const termAgents = { ...s.termAgents }
            delete termAgents[termId]
            const termCwd = { ...s.termCwd }
            delete termCwd[termId]
            const termNames = { ...s.termNames }
            delete termNames[termId]
            const termShells = { ...s.termShells }
            delete termShells[termId]
            const termModels = { ...s.termModels }
            delete termModels[termId]
            const paneHold = { ...s.paneHold }
            delete paneHold[termId]
            return {
                seen: omit(s.seen, termId),
                answered: omit(s.answered, termId),
                // The declaration goes with the session. It is a claim about a
                // live turn, so it must not outlive the pty and be inherited by
                // a pane that reuses the id.
                declared: omit(s.declared, termId),
                hooked: omit(s.hooked, termId),
                // A closed pane holds no conversation; left here, other cards
                // would report it open in a pane that no longer exists.
                resumedThisRun: omit(s.resumedThisRun, termId),
                agentStatus,
                termInit,
                termAgents,
                paneHold,
                termCwd,
                termNames,
                termShells,
                termModels,
                lastAgentTermId: s.lastAgentTermId === termId ? null : s.lastAgentTermId
            }
        })
    }

    /** sessionLabel over the live state - the name every surface shows for a pane. */
    const paneLabelIn = (
        s: AppState,
        termId: string,
        tab: { name: string; root: LayoutNode },
        projectPath: string
    ): string =>
        sessionLabel(
            termId,
            { name: tab.name, leaves: collectLeaves(tab.root) },
            projectPath,
            s,
            {
                agent: (id) => useSettings.getState().agentById(id)?.name,
                shell: (kind) => SHELL_LABELS[kind as ShellKind]
            },
            SHELL
        )

    const buildSessions = (agentsOnly: boolean): AnySession[] => {
        const s = get()
        const out: AnySession[] = []
        for (const [pid, tabs] of Object.entries(s.tabsByProject)) {
            const project = s.projects.find((p) => p.id === pid)
            for (const tab of tabs) {
                for (const termId of collectLeaves(tab.root)) {
                    const agentId = s.termAgents[termId] ?? SHELL
                    const agent = isAgentId(agentId)
                    if (agentsOnly && !agent) continue
                    out.push({
                        termId,
                        projectId: pid,
                        projectName: project?.name ?? "-",
                        projectPath: project?.path ?? "",
                        tabName: tab.name,
                        sessionName: paneLabelIn(s, termId, tab, project?.path ?? ""),
                        agentId,
                        badge: badgeFor(agentId),
                        isAgent: agent,
                        status: agent ? (s.agentStatus[termId] ?? "idle") : "idle"
                    })
                }
            }
        }
        return out
    }

    /**
     * Every session that wants you right now, and WHY.
     *
     * THE ONE ASSEMBLY. The deck bar's count, the taskbar badge and
     * Ctrl+Shift+J all read this; `wantKind` (tileState) decides each answer.
     * Before this existed the count was assembled in the deck component and the
     * chord filtered raw `waiting|attention` in this file, and the two
     * disagreed in two ways at once: `wantsYou` counts a stall, which carries
     * neither status, and it deliberately refuses to let `seen` dim one, which
     * the chord's own `seen` skip did. So the control rendered "N wants you",
     * invited a click in its tooltip, and answered it with "nothing to jump
     * to". Two filters over one word is how that happens; one function cannot
     * disagree with itself.
     *
     * `hasProcess` is tested HERE as well as inside `wantKind`, and the
     * duplication is the point: it has to happen before `promptFor`, because
     * that function needs a DERIVED status and the only status available in a
     * store action is the raw one. Past this gate the two are the same value by
     * construction (`deckKeyStatus` returns the raw status whenever there is a
     * process behind the tab), which is what makes the raw one usable — the
     * same reasoning `jumpToPending` already carried, now in one place.
     * `deckKeyStatus` itself is deliberately NOT called: it has exactly one
     * caller, the `useKeyStatus` hook, and there is no component here to hold
     * the subscription it needs (tests/signalSites.test.ts pins that).
     *
     * Built from `buildSessions`, so every id it returns has a tab behind it —
     * which is what lets `jumpToPending` report a move honestly. Walking
     * `agentStatus` instead, as the chord used to, could pick an id whose tab
     * had closed, and `jumpToTerm` then returns silently while the caller has
     * already been told it moved.
     */
    /**
     * The facts `wantKind` and `tallySession` read for one session, or `null`
     * when there is no process behind its tab. Shared by `wantKinds` and
     * `sessionTallies`, so the bar's count and the strips' counts are read off
     * one assembly.
     */
    const wantInputOf = (
        sess: AnySession,
        st: AppState,
        awaited: ReadonlySet<string>
    ): WantInput | null => {
        const id = sess.termId
        const exitCode = exitCodeOf(id)
        const held = st.paneHold[id]
        if (!hasProcess({ exitCode }, held)) return null
        return {
            status: sess.status,
            prompt: promptFor(sess, sess.status),
            exitCode,
            lastAt: getLastAt(id),
            // Helpers are why it is silent, so the silence is not a stall.
            awaited: awaited.has(id) && !st.awaitsHelpers(id),
            // "This tab is an agent", not "this agent is running" —
            // `hasProcess` above is the other half.
            alive: !!st.termAgents[id],
            held,
            agentGone: id in st.agentGone
        }
    }

    /**
     * `includeSeen`: answer as if nothing had been looked at. Only the jump's
     * fallback asks this way (a seen session still blocked on you is still
     * the deck key's "!"); every count applies `seen`.
     */
    const wantKinds = (now = Date.now(), includeSeen = false): Map<string, Want> => {
        const st = get()
        const awaited = awaitedTermIds(st.boardTasks, st.pipelineRun)
        const out = new Map<string, Want>()
        for (const sess of buildSessions(false)) {
            const id = sess.termId
            const input = wantInputOf(sess, st, awaited)
            if (!input) continue
            const kind = wantKind(input, now, !includeSeen && !!st.seen[id])
            if (!kind) continue
            out.set(id, {
                kind,
                since: kind === "stalled" ? (getLastAt(id) ?? 0) : (pendingSince.get(id) ?? 0)
            })
        }
        // Having just read the facts, say when they could next read differently.
        // Arming here rather than from a caller is what makes the alarm
        // impossible to forget: every surface that wants the answer goes
        // through this function, so every surface that could be stale is also
        // the one that (re)arms the alarm that unstales it.
        armStallClock()
        return out
    }

    // ---- The stall clock --------------------------------------------------
    //
    // ONE alarm, in the store, for the one classification that arrives with no
    // store write: wall-clock silence crossing STALL_MS. See `stallEpoch` in
    // AppState for why this is not a `setInterval` on `DeckWants`.
    //
    // Not a tick. A tick would run forever for a state that is rare; this arms
    // a single `setTimeout` for the exact instant `wantKinds` could answer
    // differently, and arms NOTHING when nothing is awaited - which is almost
    // always, because `awaitedTermIds` is empty unless a board card is in
    // `doing` or a pipeline step is running. Steady-state cost with no card
    // dispatched: one `Map` walk over the (empty) awaited set per deck render,
    // zero timers, zero renders.

    /** The pending alarm, and the instant it is set for (`null` = none armed). */
    let stallTimer: ReturnType<typeof setTimeout> | null = null
    let stallArmedFor: number | null = null

    /**
     * The identity of an answer, for "did it actually change?".
     *
     * Ids and kinds only: `since` moves with `getLastAt`, which would make
     * every reading different from the last and the comparison useless.
     */
    const wantsKey = (w: Map<string, Want>): string =>
        [...w]
            .map(([id, v]) => `${id}:${v.kind}`)
            .sort()
            .join(",")

    /**
     * The soonest instant a currently-quiet session could become stalled.
     *
     * Deliberately OVER-INCLUSIVE, and deliberately not a second copy of the
     * predicate. It reads the awaited set and `stallsAt` (one input, the only
     * one that moves silently) and nothing else - no `hasProcess`, no `alive`,
     * no `seen`. A session that will turn out not to be stalled therefore still
     * gets us out of bed, and the answer we then read is `wantKinds`' alone.
     * That asymmetry is the point: waking early costs one comparison, waking
     * late is the bug this is here to fix, and a scheduler that evaluated the
     * predicate for itself would be the twelfth surface with its own opinion.
     *
     * Crossings already in the past are skipped. They need no alarm - whatever
     * made that session awaited was itself a store write, so the deck has
     * already been back to look - and arming for a past instant would fire
     * immediately, forever.
     */
    const nextStallCrossing = (now: number): number | null => {
        const st = get()
        let soonest: number | null = null
        for (const id of awaitedTermIds(st.boardTasks, st.pipelineRun)) {
            const at = stallsAt(getLastAt(id))
            if (at === null || at <= now) continue
            if (soonest === null || at < soonest) soonest = at
        }
        return soonest
    }

    /**
     * Point the alarm at the next crossing, or disarm it if there is none.
     *
     * Idempotent by design: re-arming for the instant already armed is a no-op,
     * so calling this on every `wantKinds` (i.e. every deck render) does not
     * churn timers. `lastAt` moving LATER - the agent spoke again - is handled
     * by the alarm firing early, finding nothing changed, and re-arming from
     * here on its way out. That costs at most one wake per awaited session per
     * STALL_MS of activity.
     */
    const armStallClock = (): void => {
        const now = Date.now()
        const at = nextStallCrossing(now)
        if (at === stallArmedFor) return
        if (stallTimer) clearTimeout(stallTimer)
        stallTimer = null
        stallArmedFor = at
        if (at === null) return
        stallTimer = setTimeout(() => {
            stallTimer = null
            stallArmedFor = null
            // Did the crossing actually change the answer? Asked by evaluating
            // the SAME assembly at two instants - one millisecond before the
            // crossing, and now - rather than against a remembered result. No
            // history to get out of step, and nothing here decides what a stall
            // is: `wantKinds` does, twice, and this only compares.
            //
            // Both calls re-arm on their way out, which is how the clock keeps
            // running without an interval.
            const before = wantsKey(wantKinds(at - 1))
            const after = wantsKey(wantKinds())
            if (before !== after) set({ stallEpoch: Date.now() })
        }, at - now)
    }

    /**
     * The last count handed to the taskbar, or -1 for "never pushed".
     *
     * Idempotence, not a debounce - there is no timer here and no window in
     * which this could disagree with the deck. The count is the only input, so
     * re-sending the same number is an IPC that changes nothing; -1 means the
     * first sync pushes even a zero, which is the call that finds out whether
     * this machine has the overlay API at all.
     */
    let lastBadgeCount = -1

    // ---- Run ledger -------------------------------------------------------
    // The four write sites live in ./runRecorder — they are a cohesive unit with
    // a narrow interface, and the question they exist to answer ("may this cost
    // be summed?") is about a window in the past, which is testable there
    // without driving the whole store.
    const {
        recordCardRun,
        recordPipelineRun,
        recordSessionRun,
        claimTerm
    } = createRunRecorder(get, {
        newId,
        isAgentId,
        // Persisted with the card, so the "already recorded" guard survives a
        // quit exactly as `dispatchedAt` and `termId` do.
        markCardRecorded: (taskId, dispatchedAt) => {
            set((s) => ({
                boardTasks: s.boardTasks.map((t) =>
                    t.id === taskId ? { ...t, recordedFor: dispatchedAt } : t
                )
            }))
            persist()
        }
    })

    return {
        projects: [],
        activeId: null,
        projectMru: loadMru(),
        projectCycle: null,
        projectVisitedAt: {},
        termAgents: {},
        termInit: {},
        paneHold: {},
        termCwd: {},
        termNames: {},
        termShells: {},
        termModels: {},
        tabsByProject: {},
        activeTabByProject: {},
        activePaneByProject: {},
        composerDrafts: {},
        view: "mission",
        viewByProject: {},
        termLayout: "tabs",
        boardTasks: [],
        boardPrefs: {},
        browserState: {},
        devServerTerm: {},
        spawnSeq: 0,
        startingCards: {},
        failedStarts: {},
        activity: [],
        activityOpen: false,
        usageOpen: false,
        ideasOpen: false,
        envEditorProject: null,
        commandsEditorProject: null,
        identityEditorProject: null,
        worktreesOpen: false,
        changesTarget: null,
        prTarget: null,
        pipelineRun: null,
        pipelineResume: false,
        composerOpen: false,
        paletteOpen: false,
        launchAsk: 0,
        extendOpen: false,
        searchOpen: false,
        reviewOpen: false,
        shortcutsOpen: false,
        draggingTabId: null,
        dragPayload: null,
        pendingEditorOpen: null,
        agentStatus: {},
        declared: {},
        hooked: {},
        unmatchedHooks: 0,
        seen: {},
        paneFocusTick: 0,
        answered: {},
        agentGone: {},
        forgetAgentGone: (termId) => {
            const m = get().agentGone
            const next = forgetGone(m, termId)
            if (next !== m) set({ agentGone: next })
        },
        pruneAgentGone: (snapshot) => {
            const m = get().agentGone
            const next = pruneGone(m, snapshot)
            if (next !== m) set({ agentGone: next })
        },
        lastAgentTermId: null,
        closedSessions: [],
        zoomedPane: undefined,
        notifications: [],
        persistBlocked: null,
        notifyState: null,
        refreshNotifyState: async () => {
            set({ notifyState: await window.api.notify.state() })
        },
        badgeState: null,
        stallEpoch: 0,
        decisionEpoch: 0,
        wantsCount: () => wantKinds().size,
        sessionTallies: () => {
            const st = get()
            const now = Date.now()
            const awaited = awaitedTermIds(st.boardTasks, st.pipelineRun)
            const out = new Map<string, SessionTally>()
            for (const sess of buildSessions(false)) {
                const input = wantInputOf(sess, st, awaited)
                out.set(
                    sess.termId,
                    input
                        ? tallySession(input, now, !!st.seen[sess.termId])
                        : { verdict: "not-running", want: null }
                )
            }
            armStallClock()
            return out
        },
        unreadByProject: () => {
            const st = get()
            // Built from the same `buildSessions` walk `wantKinds` uses, so
            // every want maps to the project whose tab holds it.
            const projectOfTerm = new Map(buildSessions(false).map((x) => [x.termId, x.projectId] as const))
            return unreadByProject(wantKinds(), (id) => projectOfTerm.get(id), st.activeId, st.projectVisitedAt)
        },
        syncBadge: () => {
            const count = get().wantsCount()
            const last = get().badgeState
            // Idempotence, and the two reasons to push anyway. A count that has
            // not moved is an IPC that changes nothing - but "no answer yet"
            // (`null`) is a reason to ask, and a LATCHED FAILURE is a reason to
            // try again: without that second clause one refusal would suppress
            // every later push at the same count, so a badge that failed once
            // would stay wrong until the number happened to change. There is
            // still no timer here - the retry rides the deck's next repaint.
            if (count === lastBadgeCount && last !== null && !last.error) return
            lastBadgeCount = count
            // The description comes from the builder the CONTROL's own words
            // come from - see deck.ts. Main refuses a count with no
            // description rather than shipping a badge a screen reader reads
            // as nothing, so the `?? ""` here is not a fallback that papers
            // over a bug: it is what makes that refusal reachable and loud.
            const description = wantsYouBadgeDescription(count) ?? ""
            const report = (st: BadgeState): void => {
                const prev = get().badgeState
                set({ badgeState: st })
                // NEVER SILENT, for the reason the F9 bug cost a week: an
                // ambient signal that never appears is invisible by nature -
                // nothing changes, exactly as if no agent wanted you. So a
                // refusal is said once, and again only when it changes.
                if (st.error && st.error !== prev?.error)
                    pushActivity("attention", "", `Taskbar badge: ${st.error}`)
                else if (!st.supported && prev === null)
                    pushActivity(
                        "attention",
                        "",
                        "This system has no taskbar badge - the wants-you count is in the deck bar only"
                    )
            }
            try {
                void window.api.badge
                    .set({ count, description })
                    .then(report)
                    .catch(() =>
                        // The channel itself failed. Not something the OS did,
                        // so it is reported as what it is - but it IS reported.
                        report({
                            supported: false,
                            error: "DevDeck could not hand the badge to Windows"
                        })
                    )
            } catch {
                // A synchronous throw means the bridge is not there at all.
                // Caught because this runs inside the deck's render effect and
                // an exception there would take the whole bar down with it.
                report({ supported: false, error: "DevDeck could not reach the taskbar badge" })
            }
        },
        dismissNotification: (id) =>
            set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),

        noteSpawnAttempt: (id) => {
            neverStarted.delete(id)
            // A new process in the pane: whatever exited before is not this one.
            get().forgetAgentGone(id)
            if (spawnedThisRun.has(id)) return
            spawnedThisRun.add(id)
            // A store update, not just the module set: the waiting screen's
            // devServerAlive must re-read when a pane gets its process.
            set((s) => ({ spawnSeq: s.spawnSeq + 1 }))
        },

        init: async () => {
            const viewAtStart = get().view
            if (!dataSubscribed) {
                window.api.pty.onData(onPtyData)
                // Mirror of main's paste-draining state (renderer/src/pasting.ts).
                // Guarded because the many store tests stub `window.api.pty`
                // without it; production preload always provides it.
                if (window.api.pty.onPasting) {
                    window.api.pty.onPasting(({ id, pasting }) => setPasting(id, pasting))
                }
                // App-global, not per-pane: TerminalPane's own onExit only fires while a
                // pane is mounted, and Mission has to know about a process that died in a
                // tab you were not looking at.
                window.api.pty.onExit(({ id, exitCode, stale, started, reason }) => {
                    recordExit(id, exitCode)
                    // `started === false` means main never spawned anything at
                    // this id. Guarded on the explicit false so an older main
                    // that does not send the field is treated as "it started",
                    // which is the safe direction: it keeps the tab.
                    if (started === false) {
                        neverStarted.add(id)
                        recordNeverStarted(id, reason)
                        // writeNow, not the debounced persist: the whole point of
                        // this branch is a session that failed to start, and the
                        // failures worth guarding against are the ones where the
                        // app does not survive to flush a timer. A debounced
                        // un-persist that loses the race leaves exactly the tab
                        // this is here to remove. Proven, not assumed - the first
                        // cut of this used persist() and the tab was still in
                        // workspace.json when the app was killed seconds later.
                        writeNow()
                    }
                    // A stale exit belongs to a process a restart already spawned
                    // over (see pty.ts) - main skipped writing its corpse for the
                    // same reason, and holding this pane would freeze a "process
                    // exited" bar over a session that is actually live. recordExit
                    // above still runs unconditionally: it is the pre-existing
                    // self-healing lie (cleared by the next output, in onPtyData),
                    // not the bug this guards.
                    if (stale) return
                    // A dead process runs no sub-agents and will send no Stop;
                    // a respawn in this id re-hooks with its own SessionStart.
                    clearHelperTimer(id)
                    if (get().hooked[id]) set((s) => ({ hooked: omit(s.hooked, id) }))
                    // The corpse's output is not what a respawn in this id will say.
                    liveTails.delete(id)
                    // A prompt waiting on this process will never be read by it.
                    abortWaits(id)
                    // Hold the pane. Without this, the next remount spawns a fresh
                    // shell over the corpse - the pane is unmounted whenever its tab
                    // is not the active one, so with several terminals open that is
                    // the normal path, not an edge case.
                    set((s) => ({ paneHold: { ...s.paneHold, [id]: "restart" as const } }))
                })
                // CLI-declared attention signals. App-global for the same
                // reason `onData` is: a hook fires for the agent in a tab you
                // are not looking at, and that is precisely the case the signal
                // exists to serve.
                window.api.attention.onDeclared((signal) => get().noteDeclared(signal))
                // Optional call: test stubs that predate the channel do not
                // carry it, and a missing fact costs a display, never a claim.
                window.api.attention.onFact?.((fact) => get().noteHookFact(fact))
                // A listener stop or restart kills every running hooked pane's
                // credential (a new hook secret per start) and leaves its hooks
                // pointed at the old port - Claude reads them once, at launch.
                // Nothing DevDeck can do reaches into those processes, so it
                // says so (security review S3).
                useSettings.subscribe((now, before) => {
                    if (now.listenerEpoch === before.listenerEpoch) return
                    for (const id of Object.keys(get().hooked)) watchHelpers(id)
                    const live = get().termAgents
                    const stale = Object.entries(get().hooked).filter(
                        ([id, h]) => h.epoch === before.listenerEpoch && !!live[id]
                    ).length
                    if (stale === 0) return
                    const panes = stale === 1 ? "1 Claude pane" : `${stale} Claude panes`
                    toast(
                        `${panes} can no longer report working / waiting / done: DevDeck's listener ` +
                            `${now.mcpServer.enabled ? "restarted" : "stopped"}. Until restarted, ` +
                            `${stale === 1 ? "it keeps" : "they keep"} trying to post to the old port ` +
                            "with a credential DevDeck no longer accepts. Restart them to report again."
                    )
                })
                window.api.triggers.onFired(({ triggerId }) => get().fireTrigger(triggerId))
                // Clicking a desktop notification lands on the session it names.
                // Main raises the window (the renderer cannot focus itself
                // reliably from a background click) and sends the id here; the
                // jump is the whole point of the toast - it says WHICH agent
                // needs you, so it has to be able to take you there.
                window.api.notify.onActivate((termId) => get().jumpToTerm(termId))
                dataSubscribed = true
            }
            const [store, ws] = await Promise.all([
                window.api.projects.list(),
                window.api.workspace.load()
            ])
            // "Not there yet" is a fresh install and safe to save over. "There
            // but unreadable" is not: persisting now would replace a workspace
            // we could not read with the defaults this module started on. Only
            // the first of those unlocks writeNow().
            if (!ws.ok && ws.reason === "unreadable") {
                // The projects live in projects.json, which DID load. Returning
                // before setting them showed the first-launch "no projects"
                // screen to a user whose projects were all intact - only the
                // tabs and layout are lost. `loaded` stays false, so nothing
                // is saved over the unreadable file.
                const viewByProject: Record<string, MainView> = {}
                if (store.activeId) viewByProject[store.activeId] = "mission"
                set({
                    projects: store.projects,
                    activeId: store.activeId,
                    viewByProject,
                    persistBlocked: {
                        file: "workspace.json",
                        message:
                            "could not be read, so last session's tabs and layout weren't restored and changes to them aren't being saved. Your projects are fine."
                    }
                })
                console.error("[store] workspace.json unreadable - persistence disabled")
                return
            }
            // `projects.json` present but unreadable: main has latched it and will
            // not save over a store it could not read, so adding or removing a
            // project is a silent no-op for the whole session - and the list
            // comes back empty, which renders as a fresh install. Same bar the
            // workspace case uses, and deliberately WITHOUT its early return:
            // the workspace is fine, so tabs and layout still persist, and the
            // projects that could not be read are simply not there to show.
            if (store.unreadable) {
                set({
                    persistBlocked: {
                        file: "projects.json",
                        message:
                            "could not be read, so adding, removing and reordering projects is off for this session. Your existing projects are not lost - DevDeck just cannot see them right now."
                    }
                })
                console.error("[store] projects.json unreadable - project mutations disabled")
            }
            const w =
                (ws.ok
                    ? (ws.data as (Partial<Persisted> & { termKinds?: Record<string, string> }) | null)
                    : null) ?? {}
            // Seed the MRU with the restored active project so "previous project"
            // (Ctrl+Shift+K / switcher preselect) works from launch, using the
            // persisted history with the active project moved to the front.
            const seededMru = store.activeId
                ? recordMru(get().projectMru, store.activeId)
                : get().projectMru
            try {
                localStorage.setItem(MRU_KEY, JSON.stringify(seededMru))
            } catch {
                /* storage unavailable - ignore */
            }
            // Migrate the old termKinds → termAgents if present.
            const termAgents = w.termAgents ?? w.termKinds ?? {}
            // Validate the persisted layout at this one door. A tab whose `root`
            // is absent or from an older schema would throw in collectLeaves
            // below; drop that tab, never the project it belongs to.
            const tabsByProject = validateTabs(w.tabsByProject)
            // Agent sessions from the previous run come back needing a resume/fresh
            // choice — their ptys died with the old process, so cold-relaunching
            // would silently drop each conversation.
            const paneHold: Record<string, "resume" | "restart"> = {}
            for (const tabs of Object.values(tabsByProject) as Tab[][]) {
                for (const tab of tabs) {
                    for (const id of collectLeaves(tab.root)) {
                        if (isAgentId(termAgents[id])) paneHold[id] = "resume"
                    }
                }
            }
            // The project active at the first launch after this upgrade has no
            // remembered place yet, so it seeds from the global view: an existing
            // workspace comes back where it was rather than forgetting it.
            const startView = isMainView(w.view) ? w.view : "mission"
            const viewByProject = sanitizeViews(w.viewByProject)
            if (store.activeId && !viewByProject[store.activeId]) {
                viewByProject[store.activeId] = startView
            }
            set({
                projects: store.projects,
                activeId: store.activeId,
                projectMru: seededMru,
                termAgents,
                termInit: w.termInit ?? {},
                paneHold,
                termCwd: w.termCwd ?? {},
                termNames: w.termNames ?? {},
                termShells: w.termShells ?? {},
                termModels: restoreTermModels(w.termModels),
                tabsByProject,
                activeTabByProject: w.activeTabByProject ?? {},
                activePaneByProject: w.activePaneByProject ?? {},
                composerDrafts: w.composerDrafts ?? {},
                view: startView,
                viewByProject,
                termLayout: readTermLayout(w.termLayout),
                boardTasks: restoreBoardTasks(w.boardTasks),
                boardPrefs: restoreBoardPrefs(w.boardPrefs),
                browserState: restoreBrowserState(w.browserState)
            })
            // Launch opens the start view. A start view different from the
            // default was already counted by the view subscriber; one equal to
            // it changed nothing, so it is counted here.
            if (!launchViewCounted) {
                launchViewCounted = true
                if (viewAtStart === startView) trackViewOpen(startView)
            }
            // Only from here on does in-memory state reflect what is on disk, so
            // only from here on may a save run. Set AFTER the set() above and on
            // both the ok and the "missing" paths - a fresh install must still be
            // able to persist.
            loaded = true
        },

        addProject: async () => {
            const store = await window.api.projects.add()
            set((s) => ({
                projects: store.projects,
                activeId: store.activeId,
                view: viewAfterAdd(s, store)
            }))
        },

        removeProject: async (id) => {
            const s = get()
            for (const tab of s.tabsByProject[id] ?? []) {
                for (const termId of collectLeaves(tab.root)) {
                    window.api.pty.kill(termId)
                    forget(termId)
                    devPanesThisRun.delete(termId)
                    devPanesSpawned.delete(termId)
                }
            }
            const tabsByProject = { ...get().tabsByProject }
            delete tabsByProject[id]
            const activeTabByProject = { ...s.activeTabByProject }
            delete activeTabByProject[id]
            const activePaneByProject = { ...s.activePaneByProject }
            delete activePaneByProject[id]
            const store = await window.api.projects.remove(id)
            set({
                projects: store.projects,
                activeId: store.activeId,
                tabsByProject,
                activeTabByProject,
                activePaneByProject
            })
            // Functional, and after the await: another project's Browser panel
            // may have written its own entry while the IPC was in flight, and a
            // snapshot taken before it would put the old one back.
            set((cur) => {
                const browserState = { ...cur.browserState }
                delete browserState[id]
                const devServerTerm = { ...cur.devServerTerm }
                delete devServerTerm[id]
                return { browserState, devServerTerm }
            })
            persist()
        },

        setActiveProject: async (id) => {
            const s = get()
            const mru = recordMru(s.projectMru, id)
            // Both ends of a switch are a visit: the project you leave was on
            // screen until now, and the one you enter is on screen from now.
            // Anything that started wanting you before this instant in either
            // has had its chance to be seen, so its unread marker clears.
            const now = Date.now()
            const visited = { ...s.projectVisitedAt, [id]: now }
            if (s.activeId && s.activeId !== id) visited[s.activeId] = now
            // A project you have been in before restores its own view; one you
            // have never opened lands on Terminal, where the launcher can say
            // what this project can run. See resolveViewFor.
            set({ activeId: id, projectMru: mru, view: resolveViewFor(id, s), projectVisitedAt: visited })
            persist()
            try {
                localStorage.setItem(MRU_KEY, JSON.stringify(mru))
            } catch {
                /* storage unavailable - ignore */
            }
            await window.api.projects.setActive(id)
            ack(get().activePaneByProject[id])
        },

        switchToPreviousProject: () => {
            const prev = previousProjectId(get().projectMru, get().activeId)
            if (prev) void get().setActiveProject(prev)
        },

        /**
         * Walk back through recent projects, alt-tab style: each tap goes one
         * further back, and releasing the modifier commits where you landed.
         *
         * The order is FROZEN when the cycle starts, and MRU is not recorded
         * until commit. Both matter: `setActiveProject` records MRU on every
         * call, so a naive repeat-tap re-sorts the list under itself and just
         * ping-pongs between two projects — which is exactly what
         * switchToPreviousProject does on its own, by design.
         *
         * NOTHING moves while cycling but the selection - not even `activeId`.
         * The walk is the Alt+Tab idiom: the MRU overlay (MruOverlay) is the
         * preview, and releasing the modifier commits. It used to move
         * `activeId` on every tap, which repainted the whole stage once per
         * project walked past and made Esc-to-cancel a restore rather than a
         * no-op. Now a cancel is just dropping the selection.
         */
        cycleProject: () => {
            const st = get()
            const ids = st.projects.map((p) => p.id)
            if (ids.length < 2) return
            // Current project sorts to index 0, so the first tap lands on the
            // previous one — identical to a single switchToPreviousProject.
            const cur = st.projectCycle ?? { order: orderByMru(ids, st.projectMru), index: 0 }
            const order = cur.order.filter((id) => ids.includes(id))
            if (order.length < 2) return
            const index = (cur.index + 1) % order.length
            // Starting a walk closes the palette: left open, it would sit over
            // the project the walk lands on, listing the one you left.
            set(st.projectCycle ? { projectCycle: { order, index } } : { projectCycle: { order, index }, paletteOpen: false })
        },

        cancelProjectCycle: () => {
            if (get().projectCycle) set({ projectCycle: null })
        },

        /** Land the cycle: record MRU, persist, ack. No-op when not cycling. */
        commitProjectCycle: () => {
            const cyc = get().projectCycle
            if (!cyc) return
            set({ projectCycle: null })
            const id = cyc.order[cyc.index]
            if (get().projects.some((p) => p.id === id)) void get().setActiveProject(id)
        },

        setProjectGroup: async (id, group) => {
            const store = await window.api.projects.setGroup(id, group)
            set({ projects: store.projects })
        },

        setProjectMeta: async (id, meta) => {
            const store = await window.api.projects.setMeta(id, meta)
            set({ projects: store.projects })
        },

        addProjectByPath: async (path) => {
            const store = await window.api.projects.addPath(path)
            set((s) => ({
                projects: store.projects,
                activeId: store.activeId,
                view: viewAfterAdd(s, store)
            }))
        },

        setComposerOpen: (composerOpen) => {
            if (composerOpen) trackIfAllowed("modal.open:composer")
            set({ composerOpen })
        },
        askLaunch: () => set((s) => ({ launchAsk: s.launchAsk + 1 })),

        setPaletteOpen: (paletteOpen) => {
            if (paletteOpen) trackIfAllowed("modal.open:palette")
            set({ paletteOpen })
        },
        setExtendOpen: (extendOpen) => {
            if (extendOpen) trackIfAllowed("modal.open:extend")
            set({ extendOpen })
        },
        setSearchOpen: (searchOpen) => {
            if (searchOpen) trackIfAllowed("modal.open:search")
            set({ searchOpen })
        },
        setReviewOpen: (reviewOpen) => {
            if (reviewOpen) trackIfAllowed("modal.open:review")
            set({ reviewOpen })
        },
        setShortcutsOpen: (shortcutsOpen) => {
            if (shortcutsOpen) trackIfAllowed("modal.open:shortcuts")
            set({ shortcutsOpen })
        },

        activeProject: () => get().projects.find((p) => p.id === get().activeId),

        setView: (view) => {
            // Any view change leaves the Live board - a deck key, Ctrl+1-5, a
            // jump to a session - and gives Terminal back its own layout, so
            // the Terminal key can never land on the cross-project board.
            if (get().termLayout === "overview") set({ termLayout: layoutBeforeLiveBoard })
            set((s) => ({ view, viewByProject: rememberView(s, view) }))
            if (view === "terminal" && get().activeId) ack(get().activePaneByProject[get().activeId as string])
            persist()
        },

        addBoardTask: (projectId, title, notes) => {
            const cleanNotes = notes?.trim() ? notes.slice(0, MAX_NOTES_LENGTH) : undefined
            // A card with notes is one card: splitting its title would orphan the
            // notes on the first line or copy them onto every one. The title still
            // collapses to a single line, as dispatch pastes it as one prompt.
            const titles = cleanNotes
                ? [title.replace(/\s+/g, " ").trim()].filter(Boolean)
                : parseChecklist(title)
            if (titles.length === 0) return
            const now = Date.now()
            const created: BoardTask[] = titles.map((t) => ({
                id: newId(),
                projectId,
                title: t,
                column: "todo",
                createdAt: now,
                ...(cleanNotes ? { notes: cleanNotes } : {})
            }))
            set((s) => ({ boardTasks: [...s.boardTasks, ...created] }))
            persist()
        },
        moveBoardTask: (id, column) => {
            // Read the card before the move: reaching done is what ends the run,
            // and the record describes the card as it was at that moment. One
            // `endedAt` is shared by the card and the record so the two agree.
            const before = get().boardTasks.find((t) => t.id === id)
            const endedAt = Date.now()
            const ending = !!before?.dispatchedAt && !before.endedAt && column === "done"
            set((s) => ({
                boardTasks: s.boardTasks.map((t) => {
                    if (t.id !== id) return t
                    // Reaching done closes the cost window; moving back out of done
                    // reopens it, so a reopened card keeps accruing.
                    if (column === "done" && t.dispatchedAt && !t.endedAt) {
                        return { ...t, column, endedAt }
                    }
                    if (column !== "done" && t.endedAt) {
                        return {
                            ...t,
                            column,
                            endedAt: undefined,
                            cost: undefined,
                            costTokens: undefined,
                            costUnpriced: undefined
                        }
                    }
                    return { ...t, column }
                })
            }))
            // ENTERING `doing` rebases the session's evidence. Stated as a rule
            // about the destination on purpose, not as a list of source columns:
            // a path that was fresh against the launch baseline stays fresh for
            // the session's life, so any card put back to work would be yanked
            // forward to review on the very next idle pause having produced
            // nothing - the same "moved without evidence" complaint this whole
            // fix exists to answer, one level up. review -> doing ("not done,
            // keep going") and done -> doing (reopened; reaching done never
            // closed the pane, so its baseline is still the launch-time one) are
            // the same failure, and a column added later would be too.
            // todo -> doing matches as well, which is right: a card being
            // activated should start from a fresh baseline.
            //
            // Guarded on a LIVE agent session - once the pane is gone there is
            // nothing to baseline, and captureBaseline overwrites, so from here
            // only work done after the move counts.
            const enteringDoing = column === "doing" && !!before && before.column !== column
            if (enteringDoing && before.termId && isAgentId(get().agentOf(before.termId))) {
                captureBaseline(before.termId, sessionCwd(before.termId))
            }
            persist()
            // Written after the move, so a card that fails to record still moves.
            // Moving back out of done does not retract it: it was true when written.
            if (ending && before) recordCardRun(before, endedAt)
        },
        refreshTaskCost: async (id) => {
            const st = get()
            const task = st.boardTasks.find((t) => t.id === id)
            if (!task) return
            const win = costWindow(task, Date.now())
            if (!win) return
            // A worktree has its own path, and Claude Code names transcripts by
            // directory — so an isolated card is priced from its worktree, not the
            // project it branched from.
            const path = task.worktree || st.projects.find((p) => p.id === task.projectId)?.path
            if (!path) return
            const b = await window.api.usage.window(path, win.from, win.to).catch(() => null)
            if (!b) return
            set((s) => ({
                boardTasks: s.boardTasks.map((t) =>
                    t.id === id ? { ...t, cost: b.cost, costTokens: b.tokens, costUnpriced: b.unpriced } : t
                )
            }))
            persist()
        },
        removeBoardTask: (id) => {
            set((s) => ({ boardTasks: s.boardTasks.filter((t) => t.id !== id) }))
            persist()
        },
        restoreBoardTask: (task, at) => {
            set((s) => ({ boardTasks: reinsertTask(s.boardTasks, task, at) }))
            persist()
        },
        renameBoardTask: (id, title) => {
            const clean = cleanCardTitle(title)
            if (!clean) return
            set((s) => ({ boardTasks: s.boardTasks.map((t) => (t.id === id ? { ...t, title: clean } : t)) }))
            persist()
        },
        setBoardPref: (projectId, key, value) => {
            set((s) => ({
                boardPrefs: {
                    ...s.boardPrefs,
                    [projectId]: { ...DEFAULT_BOARD_PREFS, ...s.boardPrefs[projectId], [key]: value }
                }
            }))
            persist()
        },
        moveOrStart: async (id, column) => {
            const st = get()
            const task = st.boardTasks.find((t) => t.id === id)
            // A card already starting is waiting on its own dispatch; moving it
            // now would put it in Doing with no agent if that dispatch is refused.
            if (task && (st.startingCards[id] || autoStarting.has(id))) return
            const prefs = task ? (st.boardPrefs[task.projectId] ?? DEFAULT_BOARD_PREFS) : DEFAULT_BOARD_PREFS
            // Only a card that never ran may start an agent: one that already
            // dispatched (even if its pane is gone) moves like any other card.
            if (column !== "doing" || !task || !prefs.autoStart || task.dispatchedAt) {
                if (st.failedStarts[id]) set((s) => ({ failedStarts: without(s.failedStarts, id) }))
                st.moveBoardTask(id, column)
                return
            }
            // Not "Starting…" yet: the dispatch asks first, and the card says it
            // is starting only once that confirm is answered (dispatchBoardTask).
            if (st.failedStarts[id]) set((s) => ({ failedStarts: without(s.failedStarts, id) }))
            // A false result needs nothing here: dispatch flags its own silent
            // failures, and a cancel or a missing preset is not one.
            let threw = false
            // The move lock, held from the drop - invisible, unlike "Starting…",
            // which waits for the confirm. A second drop meanwhile is ignored
            // rather than demoted to a plain move into Doing with no agent.
            autoStarting.add(id)
            try {
                await st.dispatchBoardTask(id, { worktree: prefs.worktree })
            } catch {
                // A drop is fire-and-forget from the component: a throw here would
                // be an unhandled rejection and a card stuck saying "Starting…".
                threw = true
            } finally {
                autoStarting.delete(id)
            }
            set((s) => {
                // Failed only if the card never got its agent. A dispatch that
                // moved the card and then threw (waiting on the CLI's first byte)
                // did start one, and saying otherwise would be the lie.
                const started = !!s.boardTasks.find((t) => t.id === id)?.dispatchedAt
                return {
                    startingCards: without(s.startingCards, id),
                    failedStarts: threw && !started ? { ...s.failedStarts, [id]: true } : s.failedStarts
                }
            })
        },
        applyActivity: (cardId, summary) => {
            // Main's push is validated here as well as on restore: this is the
            // door into workspace.json, and a malformed tally would be persisted.
            if (!isActivitySummary(summary)) return
            if (!get().boardTasks.some((t) => t.id === cardId)) return
            set((s) => ({
                boardTasks: s.boardTasks.map((t) => (t.id === cardId ? { ...t, activity: summary } : t))
            }))
            persistActivity()
        },
        sessionCwd,
        agentPanesInCwd: (dir) => {
            const s = get()
            const out: { termId: string; cwd: string; agentId: string }[] = []
            for (const tabs of Object.values(s.tabsByProject)) {
                for (const tab of tabs) {
                    for (const id of collectLeaves(tab.root)) {
                        const agentId = s.termAgents[id]
                        if (!agentId || !isAgentId(agentId)) continue
                        const paneCwd = sessionCwd(id)
                        if (sameDir(paneCwd, dir)) out.push({ termId: id, cwd: paneCwd, agentId })
                    }
                }
            }
            return out
        },
        resumedThisRun: {},
        noteResumed: (termId, sessionId) =>
            set((s) => ({ resumedThisRun: { ...s.resumedThisRun, [termId]: sessionId } })),
        holdersIn: async (cwd) => {
            const st = get()
            const entries = await Promise.all(
                // Only sessions with a process: a restored pane waiting on its
                // Resume/Start card (or a stopped one held for Restart) is
                // editing nothing, so it can neither hold files nor collide -
                // counting its failed read warned of a clash that cannot happen.
                st.agentSessions().filter((s) => !(s.termId in st.paneHold)).map(async (s) => {
                    // Same one rule as the evidence read and the conflict map: an
                    // empty-string termCwd entry must fall through, not be kept.
                    const dir = sessionCwd(s.termId)
                    // null, not [] - a read that failed says nothing about
                    // whether this session is in the way.
                    const files = await window.api.git
                        .changes(dir)
                        .then((cs) => cs.map((c) => c.path) as string[] | null)
                        .catch(() => null)
                    return { termId: s.termId, sessionName: s.sessionName, cwd: dir, files }
                })
            )
            const readable = entries.filter(
                (e): e is { termId: string; sessionName: string; cwd: string; files: string[] } =>
                    e.files !== null
            )
            return {
                holders: holdersOf(readable, cwd),
                // Scoped to THIS directory, exactly as holdersOf is. Counting
                // every failed read anywhere made a session mid-rebase in project
                // B warn about a collision in project A - and, since a session
                // whose cwd is outside every open project fails the IPC guard
                // permanently, it would have latched the warning on forever.
                unreadable: entries.filter((e) => e.files === null && sameDir(e.cwd, cwd)).length
            }
        },
        dispatchBoardTask: async (id, opts) => {
            // One dispatch per card until the card records its agent. Between the
            // confirm and that moment (a project switch, and `git worktree add`,
            // which takes seconds) the card is still an undispatched Todo card,
            // so its own Dispatch or a drop into Doing with auto-start on used to
            // open a second confirm and start a second agent and worktree for it.
            if (dispatching.has(id)) return false
            const token = {}
            dispatching.set(id, token)
            const release = (): boolean => {
                if (dispatching.get(id) !== token) return false
                dispatching.delete(id)
                return true
            }
            try {
                // Any attempt, from a drop or the card's own Dispatch, retires the
                // previous attempt's "couldn't start".
                if (get().failedStarts[id]) set((s) => ({ failedStarts: without(s.failedStarts, id) }))
                const task = get().boardTasks.find((t) => t.id === id)
                if (!task) return false
                const proj = get().projects.find((p) => p.id === task.projectId)
                if (!proj) return false
                const settingsState = useSettings.getState()
                // Routing only ever targets an AI-mode preset: dispatch pastes the card's
                // title into the spawned session as its first prompt, which does nothing
                // useful in a "normal" (fixed-command) preset. A rule naming a shell preset
                // is treated exactly like a rule naming a deleted agent — skipped, falling
                // through the same way a dangling reference already does.
                const aiAgents = aiModeAgents(settingsState.agents)
                // Trust the caller's agentId only if it still names a real AI-mode preset —
                // the same subset routeAgent itself chooses from, so a caller can't hand in
                // a shell preset and have it treated as routed. (Today the only caller is
                // the board's override menu, which already lists AI-mode presets only, but
                // checking the same subset here keeps this in step with routeAgent instead
                // of trusting a wider list "just in case".)
                const requestedAgentId = opts.agentId
                const agentId =
                    requestedAgentId && aiAgents.some((a) => a.id === requestedAgentId)
                        ? requestedAgentId
                        : routeAgent(
                              settingsState.routingRules,
                              { title: task.title, projectId: task.projectId },
                              aiAgents,
                              settingsState.defaultAgentId
                          ).agentId
                // No AI-mode preset exists to name: refuse rather than proceed with a blank
                // agent, which used to fall through to a bare shell tab that received the
                // raw card title as a literal pasted command 2.8s later.
                if (!agentId) {
                    pushActivity("attention", "", "No AI agent preset is configured — add one in Settings to dispatch")
                    return false
                }
                const agent = settingsState.agents.find((a) => a.id === agentId)
                // One beat before spending real tokens: dispatch silently picked the
                // first agent preset, created a worktree, and pasted the card title
                // into the CLI — an accidental click cost money and left a worktree
                // behind. Name what's about to happen and let it be cancelled.
                // Without a worktree the new agent shares the project's working tree.
                // If someone is already editing it, say who and what they're holding —
                // the conflict map only tells you this after both have written.
                // A session we could not read is not an absence of conflict, and this
                // confirm is the last beat before real tokens are spent - it says so.
                const who = opts.worktree ? null : await get().holdersIn(proj.path)
                const clash = who
                    ? holdersSummary(who.holders) ||
                      (who.unreadable > 0
                          ? `Couldn't check ${who.unreadable === 1 ? "one session" : `${who.unreadable} sessions`} for changes, so this may still collide with an agent already working here.`
                          : "")
                    : ""

                const ok = await confirm({
                    title: "Dispatch to an agent",
                    message:
                        `Start ${agent?.name ?? agentId} on "${task.title}" in ${proj.name}` +
                        (opts.worktree ? ", in a new git worktree" : "") +
                        "? The card title is sent as its first prompt." +
                        (clash ? `\n\n${clash} Turn on "Give the agent its own worktree" to give it its own copy.` : ""),
                    confirmLabel: "Dispatch",
                    danger: !!clash
                })
                if (!ok) return false
                // Shown as "Starting…", which also hides the card's Dispatch and
                // locks its moves for the same window (TaskBoard.tsx). Only now:
                // set before the confirm, the card under the scrim claimed the
                // act was underway while you were still deciding whether to do
                // it (ux 2026-12-30 #3). A word replaces the fill once the act
                // has begun, and answering the dialog is where it begins.
                set((s) => ({ startingCards: { ...s.startingCards, [id]: true } }))
                // newTab spawns into the active project — make sure it's this task's.
                await get().setActiveProject(proj.id)

                let worktreePath: string | undefined
                let include: IncludeReport | undefined
                if (opts.worktree) {
                    const res = await window.api.git.worktreeAdd(proj.path, task.title)
                    if (!res.ok || !res.path) {
                        pushActivity("attention", "", `worktree failed: ${res.error ?? "error"}`)
                        // The feed line is easy to miss; the card says it too.
                        set((s) => ({ failedStarts: { ...s.failedStarts, [id]: true } }))
                        return false
                    }
                    worktreePath = res.path
                    include = res.include
                }
                // The card's own title, whole: the key and the tab ellipsize in
                // CSS, and the card already carries the board link. It was
                // `task ` + 24 characters + a dedupe numeral, which made the
                // deck's short tail read `1` - the same as a generated
                // `fakeb 1` beside it. A numeral is added only when another tab
                // in the project already has this exact name.
                const label = cleanLine(task.title).trim() || "task"
                const taken = (get().tabsByProject[proj.id] ?? []).some((t) => t.name === label)
                const termId = get().newTab(agentId, undefined, label, worktreePath, undefined, { exactName: !taken })
                // The tree exists whether or not the session started; say what it got.
                get().noteWorktreeInclude(termId ?? "", include)
                if (!termId) {
                    // No message anywhere else: without this the refusal is silent.
                    set((s) => ({ failedStarts: { ...s.failedStarts, [id]: true } }))
                    return false
                }
                // After the session exists: a declined confirm or a failed worktree is
                // not a dispatch.
                trackIfAllowed("board.dispatch")
                // Re-dispatching displaces the previous pane: the card stops naming it
                // below, so nothing would recognise it as owned when it eventually
                // closes, and it would write a session record over a window the
                // earlier dispatch's card record already covers. Keep it suppressed.
                // Only if it is still open — a pane already closed was recognised as
                // owned while the card still named it, and claiming it now would leave
                // an entry nothing can remove.
                const displaced = get().boardTasks.find((t) => t.id === id)?.termId
                if (displaced && displaced !== termId && get().termAgents[displaced])
                    claimTerm(displaced)
                set((s) => ({
                    boardTasks: s.boardTasks.map((t) =>
                        t.id === id
                            ? {
                                  ...t,
                                  column: "doing",
                                  termId,
                                  // Both stamped here because here is the last moment
                                  // they are guaranteed knowable: the pane closes long
                                  // before the card is filed, and the project can be
                                  // removed before that. A run record built from live
                                  // lookups afterwards would have a blank agent and a
                                  // blank project name.
                                  agentId,
                                  projectName: proj.name,
                                  worktree: worktreePath,
                                  // Opens the cost window; closed when the card hits done.
                                  dispatchedAt: Date.now(),
                                  endedAt: undefined,
                                  cost: undefined,
                                  costTokens: undefined,
                                  costUnpriced: undefined,
                                  // The previous run's tally is not a claim about this one.
                                  activity: undefined
                              }
                            : t
                    ),
                    // In Doing now, so no longer "Starting…": the prompt wait below
                    // can take seconds, and a move made meanwhile must not be
                    // swallowed as a drop on a starting card.
                    startingCards: without(s.startingCards, id)
                }))
                // The card now names its agent: from here a new Dispatch is a
                // deliberate re-dispatch (after moving it back), not a double start.
                release()
                // The card's baseline, taken where the card starts - not where the
                // pane does. Only this path ever writes task.termId, so this and the
                // rebase in moveBoardTask are the only two captures any reader can
                // reach; capturing on every launch instead meant splitActive and
                // openWorkspacePreset each fired a `git status` for a baseline
                // nothing could ever consult (a six-pane preset fired six), and a
                // fifth launch path would have had to remember to join in.
                //
                // After the set above, so sessionCwd resolves the worktree this
                // dispatch may have just created; before the 2800ms boot wait, which
                // is orders of magnitude more than this IPC round-trip needs.
                captureBaseline(termId, sessionCwd(termId))
                persist()
                // The title goes as the agent's launch argument when the CLI takes
                // one: the agent then holds it through its own startup dialogs, and
                // a declined dialog takes it along instead of leaving it to the
                // shell. Otherwise it is typed, failing closed at a dialog.
                // cleanLine either way: a control byte in it (an escape sequence
                // from a hostile idea title, or a hand-edited workspace.json) would
                // be a keystroke, not text. See shared/safeText.ts.
                // The launch prompt is prefixed (cardLaunchPrompt): a bare one-word
                // title would be argv, and `claude update` is a subcommand.
                const title = cleanLine(task.title)
                const launch = launchWithPrompt(termId, cardLaunchPrompt(title))
                if (launch !== "typed") {
                    if (launch === "withheld")
                        reportWithheld(termId, "the task", "type the card's title into the agent")
                    set({ lastAgentTermId: termId })
                    return true
                }
                // The card above is already `doing` with a cost window open and a
                // ledger line behind it, so a prompt that never landed is said so.
                // The card has no re-send, so the retry names what the user can do.
                const outcome = await promptWhenReady(termId, title, {
                    what: "the task",
                    retry: "answer it, then type the card's title into the agent"
                })
                if (outcome !== "gone") set({ lastAgentTermId: termId })
                return true
            } finally {
                // Still ours: the dispatch ended before the card got its agent.
                if (release()) set((s) => ({ startingCards: without(s.startingCards, id) }))
            }
        },

        whenReady,

        takeLaunchCommand: (termId) => {
            const line = launchLines.get(termId)
            launchLines.delete(termId)
            return line
        },

        flush: () => {
            if (persistTimer) {
                clearTimeout(persistTimer)
                persistTimer = null
            }
            writeNow()
        },
        setTermLayout: (layout) => {
            set({ termLayout: layout })
            persist()
        },
        openLiveBoard: () => {
            const cur = get().termLayout
            if (cur !== "overview") layoutBeforeLiveBoard = cur
            // Not setView: that acks the active pane, which would clear an
            // attention flag on the very surface whose job is to show it.
            set((s) => ({
                view: "terminal",
                viewByProject: rememberView(s, "terminal"),
                termLayout: "overview"
            }))
            persist()
        },
        closeLiveBoard: () => {
            // setView restores the layout the board replaced.
            get().setView("mission")
        },
        setActivityOpen: (activityOpen) => {
            if (activityOpen) trackIfAllowed("modal.open:activity")
            set({ activityOpen })
        },
        clearActivity: () => set({ activity: [] }),
        setUsageOpen: (usageOpen) => {
            if (usageOpen) trackIfAllowed("modal.open:usage")
            set({ usageOpen })
        },
        setIdeasOpen: (ideasOpen) => {
            if (ideasOpen) trackIfAllowed("modal.open:ideas")
            set({ ideasOpen })
        },
        setEnvEditorProject: (envEditorProject) => set({ envEditorProject }),
        setCommandsEditorProject: (commandsEditorProject) => set({ commandsEditorProject }),
        setIdentityEditorProject: (identityEditorProject) => set({ identityEditorProject }),

        renameSession: (termId, name) => {
            const trimmed = name.trim()
            set((s) => {
                const termNames = { ...s.termNames }
                if (trimmed) termNames[termId] = trimmed
                else delete termNames[termId]
                return { termNames }
            })
            persist()
        },

        setWorktreesOpen: (worktreesOpen) => {
            if (worktreesOpen) trackIfAllowed("modal.open:worktrees")
            set({ worktreesOpen })
        },
        openChanges: (cwd, label) => set({ changesTarget: { cwd, label } }),
        closeChanges: () => set({ changesTarget: null }),

        newAgentInWorktree: async (agentId, branch, model) => {
            const proj = get().activeProject()
            if (!proj) return undefined
            const res = await window.api.git.worktreeAdd(proj.path, branch)
            if (!res.ok || !res.path) {
                pushNotification(get().lastAgentTermId ?? "")
                pushActivity("close", get().lastAgentTermId ?? "", `worktree failed: ${res.error ?? "error"}`)
                return undefined
            }
            // Spawn the agent with its cwd pinned to the new worktree.
            const termId = get().newTab(agentId, undefined, res.branch, res.path, undefined, { model })
            if (termId) pushActivity("start", termId, `${res.branch} · worktree`)
            get().noteWorktreeInclude(termId ?? "", res.include)
            set({ worktreesOpen: false })
            return termId
        },

        noteWorktreeInclude: (termId, include) => {
            if (!include) return // no .worktreeinclude: nothing happened, nothing to say
            // Anything not copied is something the user may be counting on, so
            // it reads as attention, not as a start.
            const clean = !include.error && include.skipped.length === 0 && include.moreSkipped === 0
            pushActivity(clean ? "start" : "attention", termId, describeInclude(include))
        },

        aiOnDiff: async (cwd, kind, pickedAgentId) => {
            const agentId = pickedAgentId || useSettings.getState().agents[0]?.id || "claude"
            // Hand-off detection: if the agent about to review isn't the one that
            // last worked here, tell it so — an independent reviewer that knows it
            // didn't write the code reviews it more honestly than one that assumes
            // it did. Unknown provenance is treated as self-review (no claim made).
            const lastId = get().lastAgentTermId
            const lastAgent = lastId ? get().agentOf(lastId) : ""
            const independent = !!lastAgent && lastAgent !== agentId

            const diff = await window.api.git.fullDiff(cwd)
            const label = { review: "review", explain: "explain", commit: "commit msg", pr: "PR desc" }[kind]
            const termId = get().newTab(agentId, undefined, label, cwd)
            if (!termId) return
            // As a launch argument the request goes without the diff - one line,
            // and the agent runs `git diff HEAD` itself. Repository text is never
            // put on a command line.
            const launch = launchWithPrompt(termId, diffFallbackPrompt(kind, { independent }))
            if (launch !== "typed") {
                if (launch === "withheld")
                    reportWithheld(termId, "the diff request", "ask the agent to review `git diff HEAD`")
                set({ changesTarget: null, lastAgentTermId: termId })
                return
            }
            set({ changesTarget: null })
            // Decided when the bytes are written, after the agent has printed its
            // first output (which is when a TUI turns bracketed paste on).
            const outcome = await promptWhenReady(termId, diff, {
                encode: (d) =>
                    diffDelivery(kind, d, { independent }, paneRegistry.get(termId)?.term.modes.bracketedPasteMode),
                what: "the diff",
                retry: "answer it, then run the hand-off again"
            })
            if (outcome !== "gone") set({ lastAgentTermId: termId })
        },

        openPr: (cwd, label) => set({ prTarget: { cwd, label } }),
        closePr: () => set({ prTarget: null }),

        startReview: async (lensIds) => {
            const proj = get().activeProject()
            if (!proj) return
            const lenses = LENSES.filter((l) => lensIds.includes(l.id))
            if (lenses.length === 0) return
            const agentId = useSettings.getState().agents[0]?.id ?? "claude"
            // Grid layout so every lens reviewer is visible at once.
            get().setTermLayout("grid")
            const spawned: { termId: string; lens: Lens; launch: "launched" | "withheld" | "typed" }[] = []
            for (const lens of lenses) {
                const termId = get().newTab(agentId, undefined, `review:${lens.id}`)
                // Right after newTab, before the pane's first frame spawns it.
                if (termId) spawned.push({ termId, lens, launch: launchWithPrompt(termId, reviewPrompt(lens)) })
            }
            set((s) => ({
                reviewOpen: false,
                view: "terminal",
                viewByProject: rememberView(s, "terminal")
            }))
            // Each reviewer waits for its OWN first byte, in parallel - one slow
            // lens no longer decides when the others are typed into.
            const outcomes = await Promise.all(
                spawned.map(({ termId, lens, launch }) => {
                    if (launch === "withheld")
                        reportWithheld(termId, "the review prompt", "ask it to review `git diff HEAD`")
                    return launch !== "typed"
                        ? Promise.resolve<PromptOutcome>(launch === "launched" ? "sent" : "held")
                        : promptWhenReady(termId, reviewPrompt(lens), {
                              what: "the review prompt",
                              retry: "answer it, then start the review again"
                          })
                })
            )
            // The last reviewer the user still has; a closed one is not a target.
            const last = spawned.filter((_, i) => outcomes[i] !== "gone").pop()
            if (last) set({ lastAgentTermId: last.termId })
        },

        fireTrigger: (triggerId) => {
            const trig = useSettings.getState().triggers.find((t) => t.id === triggerId && t.enabled)
            if (!trig) return
            // Don't stomp a run already in progress.
            const run = get().pipelineRun
            if (run && (run.status === "running" || run.status === "waiting")) return
            const proj = get().projects.find((p) => p.path === trig.projectPath)
            if (!proj) return
            if (get().activeId !== proj.id) {
                set({ activeId: proj.id })
                window.api.projects.setActive(proj.id)
            }
            pushActivity("pipeline", get().lastAgentTermId ?? "", `${trig.glob || "any file"} changed · triggered`)
            get().runPipeline(trig.pipelineId, true)
        },

        stopPipeline: () => {
            pipelineToken += 1
            // Recorded here as well as in the runner: bumping the token makes the
            // runner return without ever setting a terminal status, so this is the
            // only place a stopped run is observed ending.
            recordPipelineRun(get().pipelineRun, "stopped")
            set((s) => (s.pipelineRun ? { pipelineRun: { ...s.pipelineRun, status: "stopped" } } : {}))
            setTimeout(() => {
                if (get().pipelineRun?.status === "stopped") set({ pipelineRun: null })
            }, 2500)
        },

        resumePipeline: () => set({ pipelineResume: true }),

        runPipeline: async (pipelineId, viaTrigger) => {
            const pipeline = useSettings.getState().pipelines.find((p) => p.id === pipelineId)
            if (!pipeline || !get().activeId) return
            const steps = runnableSteps(pipeline)
            if (steps.length === 0) return

            // A run spawns an agent session per step in whatever project is
            // *currently* active, which isn't always the one you think. Name both
            // before spending tokens. File triggers are already opted into, so
            // they bypass this.
            if (!viaTrigger) {
                const where = get().activeProject()?.name ?? "this project"
                const ok = await confirm({
                    title: "Run pipeline",
                    message:
                        `Run "${pipeline.name}" (${steps.length} step${steps.length === 1 ? "" : "s"}) in ${where}? ` +
                        `Each step starts an agent session.`,
                    confirmLabel: "Run"
                })
                if (!ok) return
            }

            // Starting a run stomps whatever is already in flight: the token bump
            // below makes the old runner return without ever setting a terminal
            // status, so its spend would never be recorded at all. Same shape as
            // stopPipeline, and for the same reason - this is the only place that
            // run is observed ending. recordPipelineRun ignores a run it has
            // already written, so a previous run that finished cleanly is not
            // recorded twice as "stopped".
            // The hooks-consent question, asked HERE when a step would start the
            // first Claude pane - not by the pane mid-run. Asked by the pane, it
            // held the spawn past the step's first-byte wait, so the prompt went
            // into a pty that did not exist yet and the step then hung or passed
            // on nothing (round 4 review I3). Single-flight: the pane's own check
            // then finds it answered.
            const settings = useSettings.getState()
            const claudeStep = steps.some((st) =>
                shouldAskHooksConsent({
                    isAgent: isAgentId(st.agentId),
                    command: settings.agentById(st.agentId)?.command,
                    mcp: settings.mcpServer,
                    settingsLoaded: settingsLoaded()
                })
            )
            if (claudeStep) await askHooksConsentNow()

            recordPipelineRun(get().pipelineRun, "stopped")
            pipelineToken += 1
            const token = pipelineToken
            const stale = (): boolean => token !== pipelineToken

            // Every terminal transition records the run, and it does so here
            // rather than at the five places that make one: the runner exits on
            // a step cap, a missing session, a dangling goto, a failed gate and
            // completion, and a sixth exit added later would otherwise be one
            // more run whose spend is silently discarded. recordPipelineRun
            // ignores repeats of the same run.
            const setRun = (patch: Partial<PipelineRun>): void => {
                set((s) => ({ pipelineRun: s.pipelineRun ? { ...s.pipelineRun, ...patch } : s.pipelineRun }))
                if (patch.status === "done" || patch.status === "error")
                    recordPipelineRun(get().pipelineRun, patch.status === "done" ? "done" : "failed")
            }

            // Patch one step's state in the run timeline.
            const setStep = (i: number, patch: Partial<PipelineStepState>): void =>
                set((s) =>
                    s.pipelineRun
                        ? {
                              pipelineRun: {
                                  ...s.pipelineRun,
                                  steps: s.pipelineRun.steps.map((st, idx) =>
                                      idx === i ? { ...st, ...patch } : st
                                  )
                              }
                          }
                        : s
                )
            // Mark any still-pending steps from `from` onward as skipped (early exit).
            const skipFrom = (from: number): void =>
                set((s) =>
                    s.pipelineRun
                        ? {
                              pipelineRun: {
                                  ...s.pipelineRun,
                                  steps: s.pipelineRun.steps.map((st, idx) =>
                                      idx >= from && st.status === "pending"
                                          ? { ...st, status: "skipped" }
                                          : st
                                  )
                              }
                          }
                        : s
                )

            /**
             * Wait until an agent term has settled: seen working, then idle for a beat.
             *
             * The result is a discriminated `ok`, not a three-way union of strings.
             * The union named "gone" — the session left the grid, killed or crashed
             * — and the dispatch below handled only "stopped", so a step whose agent
             * died fell into the SUCCESS branch: marked `done`, a ✓ in the pipeline
             * bar, and the run finishing `status: "done"` on work that never
             * happened. With `ok`, falling through on an outcome nobody enumerated
             * is impossible rather than merely wrong.
             */
            const waitForIdle = async (
                termId: string,
                stopsBefore: number
            ): Promise<{ ok: true } | { ok: false; reason: "stopped" | "gone" }> => {
                const start = Date.now()
                let sawWork = false
                let quietSince = 0
                for (;;) {
                    if (stale()) return { ok: false, reason: "stopped" }
                    if (!get().termAgents[termId]) return { ok: false, reason: "gone" }
                    const st = get().agentStatus[termId]
                    if (st !== "waiting") quietSince = 0
                    else if (!quietSince) quietSince = Date.now()
                    if (st === "working") sawWork = true
                    if (st === "attention") setRun({ status: "waiting" })
                    else if (get().pipelineRun?.status === "waiting") setRun({ status: "running" })
                    const elapsed = Date.now() - start
                    // Require either observed work or a minimum grace, then a stable
                    // quiet - and `waiting` is what quiet reads as. `idle` was the
                    // wrong word for it twice over: `ack` no longer rewrites a status
                    // to `idle`, so nothing reaches it after a launch, and it is now
                    // what a session reads as BEFORE its first byte (LAUNCH_STATUS),
                    // which is the opposite of finished. Left as it was, this loop's
                    // own 4s grace would have marked a step DONE - a tick in the
                    // pipeline bar - on an agent that had never produced a byte.
                    // A HOOKED pane is finished when its agent says so: a
                    // declared `Stop` after this step's prompt (`stopsBefore`
                    // was read before the prompt went in). Read per tick, so a
                    // pane that hooks mid-step - or a listener switched off
                    // mid-step - moves between the two rules honestly.
                    if (
                        stepFinished({
                            hooked: get().isHooked(termId),
                            stopsNow: get().hooked[termId]?.stops ?? 0,
                            stopsBefore,
                            status: st,
                            sawWork,
                            elapsed,
                            quietMs: quietSince ? Date.now() - quietSince : 0
                        })
                    )
                        return { ok: true }
                    await sleep(300)
                }
            }

            // Sleep in short slices so Stop (which bumps the token) interrupts a delay.
            const delay = async (ms: number): Promise<void> => {
                const until = Date.now() + ms
                while (Date.now() < until) {
                    if (stale()) return
                    await sleep(Math.min(200, until - Date.now()))
                }
            }

            // Block a checkpoint until the user hits Continue (resume) or Stop (stale).
            const waitForResume = async (): Promise<boolean> => {
                set({ pipelineResume: false })
                for (;;) {
                    if (stale()) return false
                    if (get().pipelineResume) {
                        set({ pipelineResume: false })
                        return true
                    }
                    await sleep(200)
                }
            }

            set({
                pipelineRun: {
                    pipelineId,
                    name: pipeline.name,
                    stepIndex: 0,
                    total: steps.length,
                    stepTitle: steps[0].title,
                    status: "running",
                    // Opens the run's cost window; the bar prices it from here.
                    startedAt: Date.now(),
                    projectPath: get().activeProject()?.path ?? "",
                    steps: steps.map((s) => ({
                        title: s.title,
                        agentId: s.agentId,
                        status: "pending" as const
                    }))
                }
            })
            pushActivity("pipeline", get().lastAgentTermId ?? "", `${pipeline.name} · started`)

            void (async () => {
                const liveByAgent: Record<string, string | undefined> = {}
                let i = 0
                let execCount = 0
                while (i >= 0 && i < steps.length) {
                    if (stale()) return
                    if (++execCount > RUN_STEP_CAP) {
                        setRun({ status: "error", gateMsg: `stopped: step cap (${RUN_STEP_CAP}) reached` })
                        return
                    }
                    const step = steps[i]

                    // Optional pre-step delay (interruptible by Stop). Stays
                    // "running" — a timer wait isn't blocked on the user, so it must
                    // not read as "needs you" (the run's "waiting" status).
                    if (step.delayMs && step.delayMs > 0) {
                        setRun({
                            stepIndex: i,
                            stepTitle: step.title,
                            status: "running",
                            gateMsg: `waiting ${Math.round(step.delayMs / 1000)}s`
                        })
                        await delay(step.delayMs)
                        if (stale()) return
                    }

                    // Optional manual checkpoint — pause until Continue (or Stop).
                    if (step.checkpoint) {
                        setRun({
                            stepIndex: i,
                            stepTitle: step.title,
                            status: "paused",
                            gateMsg: "paused — Continue to proceed"
                        })
                        const go = await waitForResume()
                        if (!go) return
                    }

                    setRun({ stepIndex: i, stepTitle: step.title, status: "running", gateMsg: undefined })
                    setStep(i, { status: "running" })

                    // Resolve the session once per step; retries reuse it.
                    const plan = sessionPlan(step, liveByAgent)
                    let termId = plan.termId
                    if (!plan.reuse || !termId) {
                        termId = get().newTab(step.agentId)
                        if (!termId) {
                            // Say which: a step whose agent was removed is a
                            // Settings fix, anything else is a launch that failed.
                            const problem = stepAgentProblem(step.agentId, useSettings.getState().agents)
                            setStep(i, {
                                status: "failed",
                                gateMsg:
                                    problem === "removed"
                                        ? "its agent was removed"
                                        : problem === "normal"
                                          ? "its agent is not an AI agent"
                                          : "couldn't open a session"
                            })
                            skipFrom(i + 1)
                            setRun({ status: "error" })
                            return
                        }
                        liveByAgent[step.agentId] = termId
                        // Wait for the CLI's first byte before the prompt below is
                        // written; a step whose prompt was dropped into a pty that
                        // was not reading yet ran nothing and still got a gate.
                        if (!(await whenReady(termId))) {
                            pushActivity(
                                "attention",
                                termId,
                                "printed nothing before its step prompt was sent"
                            )
                        }
                        if (stale()) return
                    } else {
                        get().jumpToTerm(termId)
                    }
                    setStep(i, { termId })

                    const attempts = maxAttempts(step.gate)
                    let passed = true
                    for (let attempt = 1; attempt <= attempts; attempt++) {
                        if (stale()) return
                        if (attempt > 1)
                            setRun({ status: "running", gateMsg: `retry ${attempt - 1}/${attempts - 1}` })

                        // Capture this attempt's output (capped tail) for gating.
                        let buf = ""
                        const off = window.api.pty.onData(({ id, data }) => {
                            if (id !== termId) return
                            buf += data
                            if (buf.length > 200_000) buf = buf.slice(buf.length - 200_000)
                        })
                        // Read BEFORE the prompt goes in: a fast agent's Stop can
                        // land inside the 600 ms below.
                        const stopsBefore = get().hooked[termId]?.stops ?? 0
                        writePty(termId, step.prompt + "\r")
                        set({ lastAgentTermId: termId })
                        await sleep(600)
                        const result = await waitForIdle(termId, stopsBefore)
                        off()
                        if (!result.ok) {
                            // "stopped" is the user's Stop: the run is already being
                            // torn down, so leave quietly. "gone" is the session
                            // dying mid-step, which used to reach the success branch
                            // below and mark the step done.
                            if (result.reason === "stopped") return
                            passed = false
                            setStep(i, { status: "failed", gateMsg: "session went away mid-step" })
                            setRun({ status: "error", gateMsg: "the agent session went away mid-step" })
                            skipFrom(i + 1)
                            return
                        }

                        if (!gateActive(step.gate)) {
                            passed = true
                            setStep(i, { status: "done" })
                            break
                        }
                        // A command gate asks the machine, not the agent: run it in
                        // the project and let the exit code decide. A text gate reads
                        // what the agent claimed.
                        let gateNote = ""
                        if (isCommandGate(step.gate)) {
                            const cwd = get().activeProject()?.path ?? ""
                            if (!cwd) {
                                passed = false
                                gateNote = "no project directory to run the check in"
                            } else {
                                setRun({ gateMsg: `running check: ${step.gate!.pattern}` })
                                const r = await window.api.checks.run(cwd, step.gate!.pattern.trim())
                                if (stale()) return
                                passed = commandGatePasses(step.gate!.mode, r.exitCode)
                                gateNote = r.timedOut
                                    ? (r.error ?? "timed out")
                                    : r.error
                                      ? r.error
                                      : `exit ${r.exitCode} in ${r.ms} ms`
                            }
                        } else {
                            passed = evaluateGate(step.gate, buf)
                        }
                        if (passed) {
                            const msg = gateNote ? `✓ gate passed · ${gateNote}` : "✓ gate passed"
                            setRun({ gateMsg: msg })
                            setStep(i, { status: "done", gateMsg: msg })
                            pushActivity("pipeline", termId, `${step.title} · gate passed`)
                            break
                        }
                        if (gateNote) setStep(i, { gateMsg: `✗ ${gateNote}` })
                        if (attempt < attempts) {
                            setRun({ gateMsg: `✗ gate failed - retrying (${attempt}/${attempts - 1})` })
                            pushActivity("pipeline", termId, `${step.title} · gate failed, retrying`)
                            await sleep(800)
                        }
                    }

                    // ---- Routing: pick the next step from the pass/fail outcome ----
                    if (stale()) return
                    let nextI: number
                    if (passed) {
                        nextI = resolveTarget(step.onPass, i, steps, "next")
                        // A goto whose target id no longer exists resolves to -1;
                        // surface that as an error instead of a success-looking "done".
                        if (nextI < 0 && typeof step.onPass === "object") {
                            setStep(i, { status: "done", gateMsg: "goto target missing" })
                            skipFrom(i + 1)
                            setRun({ status: "error", gateMsg: "goto target missing" })
                            return
                        }
                    } else {
                        pushActivity("pipeline", termId, `${step.title} · gate failed`)
                        nextI = resolveTarget(failTarget(step), i, steps, "stop")
                        if (nextI < 0) {
                            setStep(i, { status: "failed", gateMsg: "✗ gate failed - stopped" })
                            skipFrom(i + 1)
                            setRun({ status: "error", gateMsg: "✗ gate failed - stopped" })
                            return
                        }
                        setStep(i, { status: "failed", gateMsg: "✗ gate failed - routed" })
                        setRun({ gateMsg: "✗ gate failed - routed" })
                    }
                    // A goto landing at or before this step resets those steps to
                    // pending, so a loop shows fresh state on re-entry.
                    if (nextI <= i) {
                        set((s) =>
                            s.pipelineRun
                                ? {
                                      pipelineRun: {
                                          ...s.pipelineRun,
                                          steps: s.pipelineRun.steps.map((st, idx) =>
                                              idx >= nextI
                                                  ? { ...st, status: "pending", gateMsg: undefined }
                                                  : st
                                          )
                                      }
                                  }
                                : s
                        )
                    } else if (nextI > i + 1) {
                        // A forward goto jumped over steps — mark them skipped so the
                        // timeline reflects what actually ran (not stuck "pending").
                        set((s) =>
                            s.pipelineRun
                                ? {
                                      pipelineRun: {
                                          ...s.pipelineRun,
                                          steps: s.pipelineRun.steps.map((st, idx) =>
                                              idx > i && idx < nextI && st.status === "pending"
                                                  ? { ...st, status: "skipped" }
                                                  : st
                                          )
                                      }
                                  }
                                : s
                        )
                    }
                    i = nextI
                }
                if (stale()) return
                setRun({ status: "done" })
                pushActivity("pipeline", get().lastAgentTermId ?? "", `${pipeline.name} · done`)
                setTimeout(() => {
                    if (get().pipelineRun?.status === "done" && token === pipelineToken)
                        set({ pipelineRun: null })
                }, 4000)
            })()
        },

        sessions: () => buildSessions(false),
        paneLabel: (termId) => {
            const s = get()
            for (const [pid, tabs] of Object.entries(s.tabsByProject)) {
                const tab = tabs.find((t) => hasLeaf(t.root, termId))
                if (tab) return paneLabelIn(s, termId, tab, s.projects.find((p) => p.id === pid)?.path ?? "")
            }
            return s.termNames[termId] ?? "session"
        },
        agentSessions: () => buildSessions(true),

        sendToAgent: (text) => {
            const id = get().lastAgentTermId
            if (!id) return false
            writePty(id, text)
            return true
        },

        sendToTerm: async (termId, input) => {
            const s = get()
            const pid = Object.keys(s.tabsByProject).find((id) => s.tabsByProject[id].some((t) => hasLeaf(t.root, termId)))
            const projectPath = s.projects.find((p) => p.id === pid)?.path
            const block = agentSendBlock({
                inTab: !!projectPath,
                isAgent: isAgentId(s.termAgents[termId] ?? ""),
                held: s.paneHold[termId] !== undefined || exitCodeOf(termId) !== undefined,
                gone: termId in s.agentGone
            })
            if (block === "gone") return { ok: false, error: FEEDBACK_REFUSED.exited }
            if (block === "not-agent") return { ok: false, error: "that pane is not an agent session" }
            let r: Awaited<ReturnType<typeof window.api.pty.sendFeedbackToAgent>>
            try {
                r = await window.api.pty.sendFeedbackToAgent(termId, projectPath as string, input)
            } catch {
                return { ok: false, error: "could not reach the terminal" }
            }
            if (r.ok) {
                noteActed(termId)
                // Main just saw the agent there: whatever was recorded is refuted.
                get().forgetAgentGone(termId)
                return { ok: true, file: r.file }
            }
            if (r.reason === "exited") {
                // The same fact the approval refusal records: every surface stops
                // calling the shell left behind "waiting". Keyed by the decision
                // on screen when there is one (main retired it on "gone"), so
                // only a prompt drawn after this ends the record; "" when none,
                // and then any later prompt is a new one (pruneGone).
                set((st) => ({ agentGone: recordGone(st.agentGone, termId, decisionIdOf(termId) ?? "") }))
            }
            if (r.reason === "unsafe-path") {
                return {
                    ok: false,
                    error: `the project's folder name has characters DevDeck won't type into a terminal. The feedback is saved in ${r.file ?? ".devdeck/feedback/"}`
                }
            }
            return { ok: false, error: FEEDBACK_REFUSED[r.reason] ?? FEEDBACK_REFUSED.invalid }
        },

        broadcast: (termIds, text) => {
            // A pane main is pacing a paste into would consume this prompt
            // (main/ptyWriteQueue.ts), so it is skipped and named rather than
            // counted as sent.
            const sent = termIds.filter((id) => !isPasting(id))
            const skipped = termIds.filter((id) => isPasting(id))
            for (const id of sent) writePty(id, text)
            if (skipped.length) {
                toast(`Not sent to ${skipped.map(labelForTerm).join(", ")} - a paste is still going in. Send again when it finishes.`)
            }
            // Keep the focused-agent notion coherent after a fan-out.
            if (sent.length) set({ lastAgentTermId: sent[sent.length - 1] })
        },

        respondApproval: async (termId, keys, decisionId) => {
            // Through main's decision gate, never straight to the pty: the screen
            // this button was drawn from may have moved on since (a refresh lags
            // by up to 1s), and a digit typed at the next question answers that.
            // Main also refuses while a paste drains into the pane (its write
            // queue would swallow the keys), so that refusal is worded here once.
            // One answer in flight per session: the buttons stay live until main
            // replies, and a double-click would otherwise send a second answer
            // that main refuses as already given - two toasts for one action.
            if (answering.has(termId)) return
            answering.add(termId)
            let r: Awaited<ReturnType<typeof window.api.decisions.answer>>
            try {
                r = await window.api.decisions.answer(termId, decisionId, keys)
            } catch {
                toast(`Not sent to ${labelForTerm(termId)} - could not reach the terminal.`)
                return
            } finally {
                answering.delete(termId)
            }
            if (!r.ok) {
                // Main has just established the agent is gone (and retired its
                // decision). Recorded, so the session stops reading as waiting
                // the moment the prompt it was showing disappears.
                // Only "exited" (positive evidence of a bare shell) is recorded;
                // "unverified" refuses without claiming anything about the pane.
                if (r.reason === "exited") set((s) => ({ agentGone: recordGone(s.agentGone, termId, decisionId) }))
                toast(`Not sent to ${labelForTerm(termId)} - ${ANSWER_REFUSED[r.reason] ?? "it was refused."}`)
                return
            }
            // Main typed the answer only after seeing the agent alive.
            get().forgetAgentGone(termId)
            // Main wrote the keys; the bookkeeping writePty does for a typed key
            // still has to happen here, or the agent's next byte is not read as
            // the answer taking effect.
            noteActed(termId)
            // Answering IS acknowledging: whatever the agent's status still says
            // until its next byte arrives, you have dealt with this one.
            markSeen(termId)
            pushActivity("attention", termId, "answered prompt")
            // Two things nothing was saying before: a transient confirmation
            // that names what went where, and a per-session record the tile
            // reads to replace its live Approve/Deny with what it just sent.
            // Both stop at "sent" - the outcome arrives as output, or does not.
            set((s) => ({ answered: { ...s.answered, [termId]: { at: Date.now(), keys } } }))
            toast(`Sent ${describeKeys(keys)} to ${labelForTerm(termId)}`)
        },

        /**
         * Answer an agent in a sentence, from wherever you are.
         *
         * A store action so every surface that can reply — Mission's tiles
         * included — shares what "a reply" means. Trims, and refuses to send an
         * empty line: a bare carriage return into a live agent is a keystroke
         * nobody asked for.
         */
        replySession: (termId, text) => {
            const line = text.trim()
            if (!line) return
            writePty(termId, line + "\r")
            pushActivity("attention", termId, "replied")
        },

        diffCommentPanes: () => {
            // Real tab leaves, not every termAgents key, and each marked live
            // only the way devServerAlive judges it: a restored pane awaiting
            // resume, or one whose process exited, has no pty, and a write to it
            // is dropped by main without a word.
            const s = get()
            const out: PaneInfo[] = []
            for (const tabs of Object.values(s.tabsByProject))
                for (const tab of tabs)
                    for (const id of collectLeaves(tab.root)) {
                        if (!isAgentId(s.termAgents[id] ?? "")) continue
                        const live = spawnedThisRun.has(id) && hasProcess({ exitCode: exitCodeOf(id) }, s.paneHold[id])
                        out.push({ termId: id, cwd: sessionCwd(id), label: labelForTerm(id), live })
                    }
            return out
        },

        sendDiffComments: (cwd, picked) => {
            const comments = useCommentQueue.getState().byDir[queueKey(cwd)] ?? []
            if (!comments.length) return { ok: false, reason: "empty" }
            // Resolved again at the moment of sending, not trusted from the
            // render that drew the button: the pane may have closed since.
            const target = resolveCommentTarget(cwd, get().diffCommentPanes(), get().boardTasks, picked)
            if (target.kind === "none") return { ok: false, reason: target.idle ? "idle" : "none" }
            if (target.kind === "gone") return { ok: false, reason: "gone" }
            if (target.kind === "pick") return { ok: false, reason: "pick" }
            const termId = target.termId
            writePty(termId, diffCommentsDelivery(comments, paneRegistry.get(termId)?.term.modes.bracketedPasteMode))
            useCommentQueue.getState().clear(cwd)
            // Comments on a card waiting in Review mean it is being reworked.
            // moveBoardTask, not a bare column write: entering Doing rebases the
            // card's file evidence, so it is not yanked back to Review on the
            // next quiet pause having done nothing new.
            const cardId = reworkCardId(get().boardTasks, termId)
            if (cardId) get().moveBoardTask(cardId, "doing")
            set({ lastAgentTermId: termId })
            const label = labelForTerm(termId)
            pushActivity("attention", termId, `review comments sent (${comments.length})`)
            return { ok: true, label, reopened: !!cardId }
        },

        // A Set write and no `set()`, so a keystroke costs no render. Nothing
        // is recorded in `answered`: that is a record of what DEVDECK sent and
        // is shown to the user as `Sent "y" · waiting …`, and typing the answer
        // yourself must not print a confirmation for something you did.
        noteHookFact: (fact) => {
            // Proven, and a Claude pane: a forged `SessionStart` must never mark
            // a pane hooked - a Codex pane marked hooked would wait for ever for
            // a Stop it never sends (security review S1).
            if (!proven(fact.matchedBy) || !isClaudePane(fact.termId)) return
            // An agent that speaks over its hook is running: whatever refusal
            // marked this pane AGENT EXITED is refuted (agentGone.ts).
            get().forgetAgentGone(fact.termId)
            const epoch = useSettings.getState().listenerEpoch
            set((st) => ({ hooked: { ...st.hooked, [fact.termId]: applyFact(st.hooked[fact.termId], fact, epoch) } }))
            watchHelpers(fact.termId)
        },

        awaitsHelpers: (termId) => helpersPending(get().hooked[termId]) && get().isHooked(termId),

        isHooked: (termId) => {
            const h = get().hooked[termId]
            const s = useSettings.getState()
            // Same listener run, still on: otherwise the pane's credential is
            // dead and its hooks point at a port that has moved, and no Stop
            // can arrive (round 4 review I1).
            return !!h && s.mcpServer.enabled && h.epoch === s.listenerEpoch
        },

        notePaneInput: (termId) => {
            actedOn.add(termId)
            lastActAt.set(termId, Date.now())
        },

        /**
         * An agent CLI has stated its own state, over the hook route on the MCP
         * server DevDeck already runs (`main/attention.ts` did the correlation;
         * `shared/attention.ts` decided what the event MEANS).
         *
         * This writes `agentStatus` - the same field the bell branch and the
         * idle timer write, which is the same field `wantsYou` counts and
         * `useKeyStatus` derives from. That is the requirement, not an
         * implementation detail: a declared question has to feed the ONE count
         * the deck and Mission already read, or this becomes the twelfth
         * surface with its own opinion about who needs you, which is the bug
         * this codebase spent a week removing. What makes it distinguishable is
         * the record kept BESIDE the status, not a parallel count.
         *
         * Agent sessions only, and the reason is an invariant rather than
         * taste: `agentStatus` has only ever held agent sessions (every launch
         * path gates on `isAgentId`), `buildSessions` forces a shell session's
         * status to `idle` regardless, and `jumpToPending` walks the keys of
         * this record. Writing a shell pane's id into it would make the chord
         * jump to a pane no agent surface describes. A NAMED GAP: someone who
         * types `claude` into a plain shell pane and wires the hook gets the
         * activity row below and no status, because promoting a shell pane to
         * an agent session on the strength of a hook is a product decision and
         * a component change, neither of which belongs here.
         */
        noteDeclared: (said) => {
            const { termId } = said
            let signal = said
            if (!termId || !isAgentId(get().agentOf(termId))) {
                // NEVER SILENT. A hook that fires and lands nowhere is the
                // worst failure this feature has - the user believes they are
                // being told and they are not - and it is invisible by nature:
                // nothing changes, exactly as if the agent had said nothing.
                // So the arrival is reported even though the signal is not
                // usable, with the two facts needed to fix the config.
                set((st) => ({ unmatchedHooks: st.unmatchedHooks + 1 }))
                pushActivity(
                    "attention",
                    "",
                    termId
                        ? `A ${signal.event} hook matched a session with no agent (${termId})`
                        : `A ${signal.event} hook could not be matched to a session` +
                          (signal.cwd ? ` - it reported ${signal.cwd}` : "") +
                          " - check the X-DevDeck-Session header in your hook config"
                )
                return
            }
            const was = get().agentStatus[termId]
            // Only a PROVEN hook (the pane's own credential) feeds the Board's
            // record, and only on a Claude pane - the only kind launched with
            // DevDeck's hooks. A hook on the shared token can name any pane, so
            // it paints the status below and nothing more (security review S1).
            const counts = proven(signal.matchedBy) && isClaudePane(termId)
            // A pane with hand-written hooks too sends every event twice. The
            // unproven copy of "ended, helpers running" may not paint an ending
            // over (or just ahead of) the proven one, which is what decides.
            if (
                !counts &&
                signal.state === "waiting" &&
                get().isHooked(termId) &&
                (get().awaitsHelpers(termId) || !!signal.background?.helpers.length)
            )
                return
            const epoch = useSettings.getState().listenerEpoch
            set((st) => ({
                declared: { ...st.declared, [termId]: signal },
                hooked: counts
                    ? { ...st.hooked, [termId]: applyDeclared(st.hooked[termId], signal, epoch) }
                    : st.hooked
            }))
            if (counts) {
                watchHelpers(termId)
                // A hand-back with helpers still running is not one: the agent
                // is woken when they report. Everything below reads the state
                // it is really in, so no card moves and nobody is called back.
                if (signal.state === "waiting" && get().awaitsHelpers(termId)) {
                    signal = { ...signal, state: "working" }
                    // The turn did end, so what is on screen from here on is
                    // unanswered (`promptOnScreen`), whatever was typed before.
                    actedOn.delete(termId)
                    screenAt.set(termId, getFullTail(termId, 16))
                    set((st) => ({ declared: { ...st.declared, [termId]: signal } }))
                }
            }
            const working = signal.state === "working"
            // A declared `Stop` is the end of the turn, stated: the card leaves
            // Doing for Review now, not after the quiet timer's guess. Only
            // `Stop` - a `Notification` hand-back (`agent_completed`) is about a
            // background agent, and `attention` is a question mid-turn.
            if (signal.event === "Stop" && counts && !working) fileCardOnStop(termId)
            // `declared` is set FIRST so the hold is already standing when the
            // agent's next byte arrives - a chunk racing a declaration must not
            // find the gate open.
            setStatus(termId, signal.state, "declared")
            if (was === signal.state) return
            // The same two tiers the inferred path uses, from the same
            // builders: loud for a question, a beep at most for a hand-back.
            if (signal.state === "attention") raiseAttention(termId, isVisible(termId))
            else if (signal.state === "waiting" && !isVisible(termId)) notifyWaiting(termId)
        },

        setComposerDraft: (projectId, text) => {
            set((s) => ({ composerDrafts: { ...s.composerDrafts, [projectId]: text } }))
            persist()
        },

        jumpToTerm: (termId) => {
            const s = get()
            for (const [pid, tabs] of Object.entries(s.tabsByProject)) {
                const tab = tabs.find((t) => hasLeaf(t.root, termId))
                if (!tab) continue
                set({
                    activeId: pid,
                    view: "terminal",
                    viewByProject: rememberView(s, "terminal", pid),
                    activeTabByProject: { ...s.activeTabByProject, [pid]: tab.id },
                    activePaneByProject: { ...s.activePaneByProject, [pid]: termId },
                    paneFocusTick: s.paneFocusTick + 1
                })
                window.api.projects.setActive(pid)
                ack(termId)
                persist()
                return
            }
        },

        jumpToPending: () => {
            // The SAME answer the deck bar's count is rendered from, ordered.
            // Not a second filter over `agentStatus`: that filter read raw
            // `waiting|attention` and skipped anything acknowledged, so it
            // could not find a stall the count had already promised - and the
            // control had to apologise for a door it had just offered. See
            // `wantKinds`, and `wantRank` for where a stall sits in the ladder.
            const wants = [...wantKinds().entries()]
            // Attention first, then stalls, then hand-backs; oldest first
            // inside a rank. `since` is the instant each want began, so
            // "longest" means the same thing for all three even though a
            // stall's clock and a hand-over's are different facts.
            wants.sort(([, a], [, b]) => wantRank(a.kind) - wantRank(b.kind) || a.since - b.since)
            // Seen but still blocked on you: what the deck key's "!" shows.
            const seenBlocked = wants.length
                ? []
                : [...wantKinds(Date.now(), true)]
                      .filter(([, w]) => w.kind === "attention")
                      .map(([termId, w]) => ({ termId, since: w.since }))
            const target = jumpTarget(
                wants.map(([id]) => id),
                seenBlocked
            )
            if (!target) return false
            // Every id came from `buildSessions`, so its tab exists and this
            // really does move - which is what the boolean is claiming.
            get().jumpToTerm(target)
            return true
        },

        newTabIn: (projectId, agentId, initialCommand, model) => {
            if (!get().projects.some((p) => p.id === projectId)) return undefined
            // setActiveProject sets activeId synchronously before its await, so
            // newTab below already lands in the right project.
            void get().setActiveProject(projectId)
            return get().newTab(agentId, initialCommand, undefined, undefined, undefined, { model })
        },

        tabsFor: (projectId) => get().tabsByProject[projectId] ?? [],
        activeTab: (projectId) => {
            const tabs = get().tabsByProject[projectId] ?? []
            const activeId = get().activeTabByProject[projectId]
            return tabs.find((t) => t.id === activeId) ?? tabs[0]
        },
        activePane: (projectId) => get().activePaneByProject[projectId],
        agentOf: (termId) => get().termAgents[termId] ?? SHELL,
        projectIdOfTerm: (termId) => {
            for (const [pid, tabs] of Object.entries(get().tabsByProject))
                if (tabs.some((t) => hasLeaf(t.root, termId))) return pid
            return undefined
        },

        newTab: (agentId, initialCommand, label, cwd, shellKind, opts) => {
            const projectId = opts?.projectId ?? get().activeId
            if (!projectId) return undefined
            const termId = newId()
            const tabId = newId()
            const preset = isAgentId(agentId) ? useSettings.getState().agentById(agentId) : undefined
            const baseLabel = tabBaseLabel({
                label,
                agentName: preset?.name,
                command: preset ? undefined : initialCommand,
                cwd,
                projectPath: get().projects.find((p) => p.id === projectId)?.path
            })
            // Agents default to their command; a shell only runs an explicit command (e.g. ssh).
            // Blank is absent here: `??` let a preset's `""` through and wrote a
            // blank line into the fresh shell, so the pane opened and nothing
            // whatsoever happened. See agentInitCommand.
            const init = agentInitCommand(
                isAgentId(agentId),
                initialCommand,
                preset?.command,
                agentId
            )
            // Numbered per label (tabStrip.nextTabName), not by tab count.
            const tab: Tab = {
                id: tabId,
                name:
                    opts?.exactName && label?.trim()
                        ? label
                        : nextTabName(baseLabel, (get().tabsByProject[projectId] ?? []).map((t) => t.name)),
                root: leaf(termId)
            }
            set((s) => ({
                termAgents: { ...s.termAgents, [termId]: agentId },
                termInit: init ? { ...s.termInit, [termId]: init } : s.termInit,
                termCwd: cwd ? { ...s.termCwd, [termId]: cwd } : s.termCwd,
                termShells:
                    !isAgentId(agentId) && shellKind
                        ? { ...s.termShells, [termId]: shellKind }
                        : s.termShells,
                termModels:
                    isAgentId(agentId) && opts?.model !== undefined
                        ? { ...s.termModels, [termId]: opts.model }
                        : s.termModels,
                agentStatus: isAgentId(agentId)
                    ? { ...s.agentStatus, [termId]: LAUNCH_STATUS }
                    : s.agentStatus,
                tabsByProject: {
                    ...s.tabsByProject,
                    [projectId]: [...(s.tabsByProject[projectId] ?? []), tab]
                },
                // Not for a background tab: nothing on screen shows it, so
                // "send to agent" would silently retarget another project's
                // agent (a phone launch - round 6 review M1).
                lastAgentTermId: isAgentId(agentId) && !opts?.background ? termId : s.lastAgentTermId,
                // A background pane (the browser's dev server) must leave the
                // browser in front: the tab is added, nothing is switched to it.
                ...(opts?.background
                    ? {}
                    : {
                          activeTabByProject: { ...s.activeTabByProject, [projectId]: tabId },
                          activePaneByProject: { ...s.activePaneByProject, [projectId]: termId },
                          view: "terminal" as const,
                          viewByProject: rememberView(s, "terminal", projectId)
                      })
            }))
            if (isAgentId(agentId)) {
                beginAgentSession(termId)
                pushActivity("start", termId, `${tab.name} · started`)
                // The directory, not just the project: an isolated session runs in
                // `cwd` (a worktree), which is its own transcript folder.
                useSettings
                    .getState()
                    .logUsageStart(
                        termId,
                        agentId,
                        projectId,
                        cwd || get().projects.find((p) => p.id === projectId)?.path
                    )
            }
            // ssh profiles open as plain shells (a SHELL tab with an ssh command),
            // so the store cannot tell them apart and there is no "ssh" kind.
            trackIfAllowed(isAgentId(agentId) ? "pane.open:agent" : "pane.open:shell")
            persist()
            return termId
        },

        setBrowserUrl: (projectId, url) => {
            const before = get().browserState[projectId]
            const after = visitUrl(before, url)
            if (after === before) return
            set((s) => ({ browserState: { ...s.browserState, [projectId]: after } }))
            persist()
        },

        setBrowserCurrent: (projectId, url) => {
            const before = get().browserState[projectId]
            const after = setCurrentUrl(before, url)
            if (after === before) return
            set((s) => ({ browserState: { ...s.browserState, [projectId]: after } }))
            persist()
        },

        setDevCommand: (projectId, command) => {
            const blank = command.trim() === ""
            const cmd = validDevCommand(command)
            if (!cmd && !blank) return
            set((s) => {
                const entry: BrowserEntry = { ...(s.browserState[projectId] ?? { recents: [] }) }
                if (cmd) entry.devCommand = cmd
                else delete entry.devCommand
                return { browserState: { ...s.browserState, [projectId]: entry } }
            })
            persist()
        },

        devServerAlive: (projectId, command) => {
            const s = get()
            const leaves = (s.tabsByProject[projectId] ?? []).flatMap((t) => collectLeaves(t.root))
            return findDevServerPane(
                {
                    leaves,
                    termAgents: s.termAgents,
                    termInit: s.termInit,
                    // Spawned this run, no recorded exit and no hold.
                    isLive: (id) =>
                        spawnedThisRun.has(id) && hasProcess({ exitCode: exitCodeOf(id) }, s.paneHold[id])
                },
                s.devServerTerm[projectId],
                command ?? s.browserState[projectId]?.devCommand,
                (a) => !!a && isAgentId(a)
            )
        },

        startDevServer: (projectId, command) => {
            const cmd = validDevCommand(command)
            if (!cmd) return null
            const alive = get().devServerAlive(projectId, cmd)
            if (alive) {
                recordDevPane(projectId, alive)
                return alive
            }
            // newTab spawns into the active project; starting another project's
            // server from here would put the pane in the wrong project.
            if (get().activeId !== projectId) return null
            const path = get().projects.find((p) => p.id === projectId)?.path
            const settings = useSettings.getState()
            const shell = settings.resolveShell(settings.terminal.shell)
            if (!shell) return null
            const termId = get().newTab(SHELL, cmd, "dev server", path, undefined, { background: true })
            if (!termId) return null
            devPanesSpawned.add(termId)
            // Spawned now: a background tab's pane does not mount, so waiting
            // for TerminalPane would run nothing while the panel said it was
            // running (final review C1). When the pane does mount, its own
            // create re-attaches to this process and replays its output.
            const opts = ptyCreateOpts({
                termId,
                cmd,
                cwd: get().termCwd[termId] ?? path,
                cols: 80,
                rows: 24,
                projectId,
                agentId: SHELL,
                preset: undefined,
                mcp: settings.mcpServer,
                shell
            })
            if (opts) {
                get().noteSpawnAttempt(termId)
                window.api.pty.create(opts)
            }
            // Recorded synchronously: a second click lands on this pane, which
            // has no exit yet, so it reads as alive while the server boots.
            recordDevPane(projectId, termId)
            return termId
        },

        runCommandTab: (command, label) => {
            const s = get()
            const pid = s.activeId
            if (!pid) return
            // Reuse a shell tab already launched with this exact command, so hitting
            // Run/Watch twice focuses the running one instead of spawning a rival.
            for (const tab of s.tabsByProject[pid] ?? []) {
                for (const termId of collectLeaves(tab.root)) {
                    const agentId = s.termAgents[termId] ?? SHELL
                    if (!isAgentId(agentId) && s.termInit[termId] === command) {
                        s.jumpToTerm(termId)
                        return
                    }
                }
            }
            get().newTab(SHELL, command, label ?? command)
        },

        releaseHold: (termId) => {
            if (!(termId in get().paneHold)) return
            // agentId is read here, before the clearing set() below: this set()
            // does not touch termAgents, but the read still has to stay on this
            // side of it, because the whole point is to decide accounting from
            // the pane's state as the caller found it, not from state a clear
            // just changed underneath the decision.
            const agentId = get().termAgents[termId]
            set((s) => {
                const paneHold = { ...s.paneHold }
                delete paneHold[termId]
                return { paneHold }
            })
            // The bail runs AFTER the clear above, not before: a plain shell's
            // hold must be released on restart the same as an agent pane's, even
            // though a plain shell gets no accounting. It still runs before
            // markLaunched/logUsageStart below, so a plain shell - which has no
            // agent id and costs nothing - never gets a usage event logged for it.
            if (!isAgentId(agentId)) return
            // Resume and restart are the only two ways an agent pane starts
            // without going through newTab, so without this the pane spends real
            // money that no usage event has ever seen. It is not only its own
            // missing record: exclusivity is answered from usageLog, so an
            // unlogged session sitting in a project directory silently lets every
            // card, pipeline and session whose window it overlaps be written as
            // an exclusive receipt over money that was partly its.
            //
            // Every mode logs. "fresh" starts a new conversation and "restart"
            // follows a crash, but each is the same agent in the same directory
            // costing the same money - the distinction matters to the user's
            // context, not to the accounting.
            const projectId = get().projectIdOfTerm(termId) ?? get().activeId ?? ""
            // `||`, not `??`: an empty-string entry in termCwd must fall through
            // to the project path the same way newTab's logUsageStart call does,
            // rather than being kept as a cwd-less event.
            const cwd = get().termCwd[termId] || get().projects.find((p) => p.id === projectId)?.path
            // Close the crashed run's event BEFORE opening this one. logUsageStart
            // appends unconditionally and nothing else ends an event when a process
            // dies, so without this a pane that crashed at T1 and got resumed at T2
            // leaves its T0 event open until the pane is finally closed at T3 -
            // stamping endedAt=T3 on both the stale event and the new one, and
            // UsagePanel sums durationOf per event, so the dead gap T1-T2 gets
            // billed twice: once as part of the stale event, once as part of the
            // new one's own runtime. logUsageEnd is a no-op for an id with no open
            // event, so this costs nothing on the ordinary "resume a restored
            // session" path.
            useSettings.getState().logUsageEnd(termId)
            beginAgentSession(termId)
            useSettings.getState().logUsageStart(termId, agentId, projectId, cwd)
        },

        splitActive: (dir, agentId) => {
            const s = get()
            const projectId = s.activeId
            if (!projectId) return
            const tab = s.activeTab(projectId)
            if (!tab) return
            const target = s.activePane(projectId) ?? firstLeaf(tab.root)
            const newTermId = newId()
            const preset = isAgentId(agentId) ? useSettings.getState().agentById(agentId) : undefined
            const root = splitLeaf(tab.root, target, dir, newTermId)
            const tabs = (s.tabsByProject[projectId] ?? []).map((t) =>
                t.id === tab.id ? { ...t, root } : t
            )
            // The same rule as newTab: a blank preset command is absent, not a
            // blank line typed into the fresh shell.
            const init = agentInitCommand(isAgentId(agentId), undefined, preset?.command, agentId)
            // No name is stamped here. The split used to write "shell 1 (2)"
            // while its pane header said "shell 1 · pane 2"; every surface now
            // derives the pane's name from the same facts (sessionLabel), which
            // already tells two panes of one tab apart.
            set({
                termAgents: { ...s.termAgents, [newTermId]: agentId },
                termInit: init ? { ...s.termInit, [newTermId]: init } : s.termInit,
                agentStatus: isAgentId(agentId)
                    ? { ...s.agentStatus, [newTermId]: LAUNCH_STATUS }
                    : s.agentStatus,
                tabsByProject: { ...s.tabsByProject, [projectId]: tabs },
                activePaneByProject: { ...s.activePaneByProject, [projectId]: newTermId },
                lastAgentTermId: isAgentId(agentId) ? newTermId : s.lastAgentTermId
            })
            if (isAgentId(agentId)) {
                beginAgentSession(newTermId)
                // A split agent is a session like any other: it starts in the
                // activity log as newTab's do, so it is not a second-class one.
                pushActivity("start", newTermId, `${tab.name} · split · started`)
                useSettings
                    .getState()
                    .logUsageStart(
                        newTermId,
                        agentId,
                        projectId,
                        s.projects.find((p) => p.id === projectId)?.path
                    )
            }
            persist()
        },

        closePaneSilent: (termId) => {
            const s = get()
            if (isAgentId(s.agentOf(termId))) pushActivity("close", termId)
            let ownerProject: string | undefined
            let ownerTab: Tab | undefined
            for (const [pid, tabs] of Object.entries(s.tabsByProject)) {
                const t = tabs.find((tab) => hasLeaf(tab.root, termId))
                if (t) {
                    ownerProject = pid
                    ownerTab = t
                    break
                }
            }
            // Record what would be needed to bring this back, BEFORE forget()
            // below deletes the maps it reads (agent, cwd, shell, name).
            if (ownerProject && ownerTab) {
                const closingAgent = s.agentOf(termId)
                set({
                    closedSessions: pushClosed(s.closedSessions, {
                        termId,
                        projectId: ownerProject,
                        tabId: ownerTab.id,
                        tabName: ownerTab.name,
                        ...((): { tabIndex: number; tabLeftOf: string | null } => {
                            const strip = s.tabsByProject[ownerProject!] ?? []
                            const i = strip.findIndex((t) => t.id === ownerTab!.id)
                            return { tabIndex: i, tabLeftOf: i > 0 ? strip[i - 1].id : null }
                        })(),
                        name: s.termNames[termId] ?? ownerTab.name,
                        agentId: closingAgent,
                        isAgent: isAgentId(closingAgent),
                        cwd: s.termCwd[termId],
                        shellKind: s.termShells[termId],
                        initialCommand: s.termInit[termId],
                        sessionId: s.resumedThisRun[termId],
                        closedAt: Date.now()
                    })
                })
                // A hook binding (main) is the stronger record: it follows the
                // conversation even after a /clear started a new one. It is
                // async, so patch the entry in once it answers - well before
                // anyone can press undo. Matched on cwd + agent like the
                // restore path, so a repurposed pane id cannot leak in.
                if (isAgentId(closingAgent)) {
                    const cwd = s.termCwd[termId]
                    // Optional-chained: a test stub (or an old preload) without
                    // agentSessions must not turn closing a pane into a throw.
                    void window.api.agentSessions
                        ?.all?.()
                        ?.then((bindings) => {
                            const b = bindings[termId]
                            if (!b || b.agentId !== closingAgent || (cwd && b.cwd !== cwd)) return
                            set((cur) => ({
                                closedSessions: cur.closedSessions.map((c) =>
                                    c.termId === termId ? { ...c, sessionId: b.cliSessionId } : c
                                )
                            }))
                        })
                        ?.catch(() => undefined)
                }
            }
            window.api.pty.kill(termId)
            forget(termId)
            if (!ownerProject || !ownerTab) return

            const newRoot = removeLeaf(ownerTab.root, termId)
            const tabsByProject = { ...get().tabsByProject }
            const activeTabByProject = { ...s.activeTabByProject }
            const activePaneByProject = { ...s.activePaneByProject }

            if (newRoot === null) {
                const before = tabsByProject[ownerProject] ?? []
                const closedIndex = before.findIndex((t) => t.id === ownerTab!.id)
                const remaining = before.filter((t) => t.id !== ownerTab!.id)
                tabsByProject[ownerProject] = remaining
                if (activeTabByProject[ownerProject] === ownerTab.id) {
                    const next = neighbourAfterClose(remaining, closedIndex)
                    activeTabByProject[ownerProject] = next?.id
                    activePaneByProject[ownerProject] = next ? firstLeaf(next.root) : undefined
                }
            } else {
                tabsByProject[ownerProject] = (tabsByProject[ownerProject] ?? []).map((t) =>
                    t.id === ownerTab!.id ? { ...t, root: newRoot } : t
                )
                if (activePaneByProject[ownerProject] === termId) {
                    activePaneByProject[ownerProject] = firstLeaf(newRoot)
                }
            }
            set({ tabsByProject, activeTabByProject, activePaneByProject })
            persist()
        },

        closeActivePane: () => {
            const s = get()
            const projectId = s.activeId
            if (!projectId) return
            const pane = s.activePane(projectId)
            if (pane) void s.requestClosePane(pane)
        },

        requestClosePane: async (termId) => {
            // Synchronous when there is nothing to check: an agent pane (its
            // Undo resumes the conversation) or no busy check to ask. Only a
            // shell pays the round trip.
            if (isAgentId(get().agentOf(termId)) || !canCheckBusy()) {
                get().closePane(termId)
                return
            }
            if (!(await okToClose([termId], (id) => get().paneLabel(id)))) return
            // The pane may have gone while the question was open.
            const still = Object.values(get().tabsByProject).some((tabs) => tabs.some((t) => hasLeaf(t.root, termId)))
            if (still) get().closePane(termId)
        },

        closePane: (termId) => {
            // The default closer, so a new call site gets the safe behaviour
            // without having to know that the other one exists. A closer that
            // must NOT offer undo - a finished pipeline step, the multi-pane tab
            // close - says so by calling `closePaneSilent`.
            const s = get()
            const label = s.paneLabel(termId)
            s.forgetAgentGone(termId)
            s.closePaneSilent(termId)
            // This toast's Undo reopens THIS pane, whatever was closed since.
            undoToast(`Closed ${label}`, () => get().reopenLastClosed(termId))
        },

        toggleZoomPane: (paneId) => {
            const s = get()
            const target = paneId ?? (s.activeId ? s.activePane(s.activeId) : undefined)
            if (!target) return
            set({ zoomedPane: toggleZoom(s.zoomedPane, target) })
        },

        reopenLastClosed: (closedTermId) => {
            const s = get()
            const entry = closedTermId
                ? s.closedSessions.find((c) => c.termId === closedTermId)
                : s.closedSessions[0]
            if (!entry) {
                if (closedTermId) toast("That session is too far back to reopen")
                return
            }
            const rest = s.closedSessions.filter((c) => c !== entry)
            const tabs = s.tabsByProject[entry.projectId] ?? []
            const preset = entry.isAgent
                ? useSettings.getState().agentById(entry.agentId)
                : undefined
            const command = reopenCommand(entry, preset)
            const plan = restorePlan(entry, tabs)
            // Say what undo could and could not put back, and mark the
            // conversation as held so another pane's restore won't claim it.
            const noteReopen = (newTermId: string): void => {
                if (!entry.isAgent) return
                if (entry.sessionId && command?.includes(entry.sessionId)) {
                    get().noteResumed(newTermId, entry.sessionId)
                } else if (!command) {
                    toast(`${entry.name} can't resume its conversation, so it started fresh`)
                }
            }

            // The entry is consumed either way: one undo, one reopen, so a second
            // press cannot spawn a duplicate of the same session.
            if (plan.kind === "new-tab") {
                // newTab spawns into the ACTIVE project, so point that at the
                // entry's project first - undo can be pressed after a switch.
                set({ activeId: entry.projectId, closedSessions: rest })
                // Its own name back ("shell 6", not "shell 6 5"), in its old place.
                const reopened = get().newTab(entry.agentId, command, entry.tabName, entry.cwd, entry.shellKind, {
                    exactName: true
                })
                if (reopened) {
                    noteReopen(reopened)
                    const tabs = get().tabsByProject[entry.projectId] ?? []
                    const mine = tabs.find((t) => hasLeaf(t.root, reopened))
                    const others = tabs.filter((t) => t !== mine)
                    const at = reopenIndex(others, entry.tabLeftOf, entry.tabIndex)
                    if (mine && at !== undefined) {
                        set((cur) => ({
                            tabsByProject: {
                                ...cur.tabsByProject,
                                [entry.projectId]: moveTabTo(tabs, mine.id, at)
                            }
                        }))
                        persist()
                    }
                }
                return
            }

            const tab = tabs.find((t) => t.id === plan.tabId)
            if (!tab) return
            const termId = newId()
            const root = splitLeaf(tab.root, firstLeaf(tab.root), "row", termId)
            set({
                closedSessions: rest,
                activeId: entry.projectId,
                view: "terminal",
                viewByProject: rememberView(s, "terminal", entry.projectId),
                termAgents: { ...s.termAgents, [termId]: entry.agentId },
                termInit: command ? { ...s.termInit, [termId]: command } : s.termInit,
                termCwd: entry.cwd ? { ...s.termCwd, [termId]: entry.cwd } : s.termCwd,
                // Only a name the user gave survives: a pane closed without one
                // recorded its tab's name, and writing that here would pin the
                // reopened pane to a "custom" name identical to its tab's.
                termNames:
                    entry.name && entry.name !== entry.tabName
                        ? { ...s.termNames, [termId]: entry.name }
                        : s.termNames,
                termShells: entry.shellKind
                    ? { ...s.termShells, [termId]: entry.shellKind }
                    : s.termShells,
                agentStatus: entry.isAgent
                    ? { ...s.agentStatus, [termId]: LAUNCH_STATUS }
                    : s.agentStatus,
                tabsByProject: {
                    ...s.tabsByProject,
                    [entry.projectId]: tabs.map((t) => (t.id === tab.id ? { ...t, root } : t))
                },
                activeTabByProject: { ...s.activeTabByProject, [entry.projectId]: tab.id },
                activePaneByProject: { ...s.activePaneByProject, [entry.projectId]: termId },
                lastAgentTermId: entry.isAgent ? termId : s.lastAgentTermId
            })
            noteReopen(termId)
            if (entry.isAgent) {
                beginAgentSession(termId)
                pushActivity("start", termId, `${entry.name} · reopened`)
                useSettings
                    .getState()
                    .logUsageStart(
                        termId,
                        entry.agentId,
                        entry.projectId,
                        entry.cwd || s.projects.find((p) => p.id === entry.projectId)?.path
                    )
            }
            persist()
        },

        renameTab: (projectId, tabId, name) => {
            set((s) => ({
                tabsByProject: {
                    ...s.tabsByProject,
                    [projectId]: (s.tabsByProject[projectId] ?? []).map((t) =>
                        t.id === tabId ? { ...t, name: name || t.name } : t
                    )
                }
            }))
            persist()
        },

        setActiveTab: (projectId, tabId) => {
            const s = get()
            const tab = (s.tabsByProject[projectId] ?? []).find((t) => t.id === tabId)
            const pane = tab ? firstLeaf(tab.root) : undefined
            set({
                activeTabByProject: { ...s.activeTabByProject, [projectId]: tabId },
                activePaneByProject: { ...s.activePaneByProject, [projectId]: pane }
            })
            ack(pane)
            persist()
        },

        // Snapshot the active project's layout (tabs/splits + each pane's agent +
        // launch command) as a named preset.
        saveWorkspacePreset: (projectId, name) => {
            const tabs = get().tabsByProject[projectId] ?? []
            if (tabs.length === 0) return undefined
            const s = get()
            const toPreset = (n: LayoutNode): PresetNode =>
                n.kind === "leaf"
                    ? { kind: "leaf", agentId: s.termAgents[n.termId] ?? SHELL, init: s.termInit[n.termId] }
                    : { kind: "split", dir: n.dir, children: n.children.map(toPreset) }
            const presetTabs: PresetTab[] = tabs.map((t) => ({ name: t.name, root: toPreset(t.root) }))
            const all = useSettings.getState().workspacePresets
            const taken = all.filter((p) => p.projectId === projectId).map((p) => p.name)
            const finalName = uniqueLayoutName(cleanLayoutName(name, nextLayoutName(taken)), taken)
            useSettings.getState().setWorkspacePresets([
                ...all,
                { id: newId(), projectId, name: finalName, tabs: presetTabs }
            ])
            return finalName
        },

        // Re-open a saved layout as fresh tabs/sessions (new pty ids), replacing
        // or added to the project's tabs; panes spawn on mount with their
        // stored launch command.
        openWorkspacePreset: (presetId, opts) => {
            const preset = useSettings.getState().workspacePresets.find((p) => p.id === presetId)
            if (!preset) return
            const pid = preset.projectId
            // Opening another project's layout is a visit: through
            // setActiveProject so it lands in MRU (the B3 rule). It sets
            // activeId synchronously; the view is set to Terminal below.
            if (get().activeId !== pid) void get().setActiveProject(pid)
            if (opts?.replace) {
                // Through the ordinary closer so each session lands in the
                // Reopen ring and its pty is killed; the caller has confirmed.
                const open = (get().tabsByProject[pid] ?? []).flatMap((t) => collectLeaves(t.root))
                for (const termId of [...new Set(open)]) get().closePaneSilent(termId)
            }
            const termAgents = { ...get().termAgents }
            const termInit = { ...get().termInit }
            const agentStatus = { ...get().agentStatus }
            const startedAgents: string[] = []
            const toLayout = (n: PresetNode): LayoutNode => {
                if (n.kind === "leaf") {
                    const termId = newId()
                    termAgents[termId] = n.agentId
                    if (n.init) termInit[termId] = n.init
                    if (isAgentId(n.agentId)) {
                        agentStatus[termId] = LAUNCH_STATUS
                        startedAgents.push(termId)
                    }
                    return leaf(termId)
                }
                return { kind: "split", dir: n.dir, children: n.children.map(toLayout) }
            }
            const restored: Tab[] = preset.tabs.map((t) => ({
                id: newId(),
                name: t.name,
                root: toLayout(t.root)
            }))
            const first = restored[0]
            set((s) => ({
                activeId: pid,
                termAgents,
                termInit,
                agentStatus,
                tabsByProject: {
                    ...s.tabsByProject,
                    [pid]: [...(s.tabsByProject[pid] ?? []), ...restored]
                },
                activeTabByProject: { ...s.activeTabByProject, [pid]: first.id },
                activePaneByProject: { ...s.activePaneByProject, [pid]: firstLeaf(first.root) },
                view: "terminal",
                viewByProject: rememberView(s, "terminal", pid)
            }))
            for (const termId of startedAgents) {
                beginAgentSession(termId)
                useSettings
                    .getState()
                    .logUsageStart(
                        termId,
                        termAgents[termId],
                        pid,
                        get().projects.find((p) => p.id === pid)?.path
                    )
            }
            persist()
        },

        deleteWorkspacePreset: (presetId) => {
            const all = useSettings.getState().workspacePresets
            useSettings.getState().setWorkspacePresets(all.filter((p) => p.id !== presetId))
        },

        setDraggingTabId: (draggingTabId) => set({ draggingTabId }),
        setDragPayload: (dragPayload) => set({ dragPayload }),

        openInEditor: (projectId, path, line) => {
            void get().setActiveProject(projectId)
            get().setView("editor")
            set({ pendingEditorOpen: { path, line } })
        },
        clearPendingEditorOpen: () => set({ pendingEditorOpen: null }),

        reorderTabs: (projectId, fromTabId, toTabId) => {
            const tabs = get().tabsByProject[projectId] ?? []
            const from = tabs.findIndex((t) => t.id === fromTabId)
            const to = tabs.findIndex((t) => t.id === toTabId)
            if (from < 0 || to < 0 || from === to) return
            const next = [...tabs]
            const [moved] = next.splice(from, 1)
            next.splice(to, 0, moved)
            set((s) => ({ tabsByProject: { ...s.tabsByProject, [projectId]: next } }))
            persist()
        },

        // Graft the source tab's whole layout into a pane of another tab, then
        // drop the now-empty source tab. Ptys persist (panes re-attach on remount).
        moveTabToPane: (projectId, sourceTabId, targetPaneId, dir, side) => {
            const s = get()
            const tabs = s.tabsByProject[projectId] ?? []
            const source = tabs.find((t) => t.id === sourceTabId)
            const targetTab = tabs.find((t) => hasLeaf(t.root, targetPaneId))
            if (!source || !targetTab || targetTab.id === sourceTabId) return
            const newRoot = splitLeafWith(targetTab.root, targetPaneId, dir, side, source.root)
            const next = tabs
                .filter((t) => t.id !== sourceTabId)
                .map((t) => (t.id === targetTab.id ? { ...t, root: newRoot } : t))
            set({
                tabsByProject: { ...s.tabsByProject, [projectId]: next },
                activeTabByProject: { ...s.activeTabByProject, [projectId]: targetTab.id },
                activePaneByProject: {
                    ...s.activePaneByProject,
                    [projectId]: firstLeaf(source.root)
                },
                draggingTabId: null
            })
            persist()
        },

        focusPane: (projectId, termId) => {
            set((s) => ({
                activePaneByProject: { ...s.activePaneByProject, [projectId]: termId }
            }))
            ack(termId)
            persist()
        },

        cycleTab: (dir) => {
            const s = get()
            const projectId = s.activeId
            if (!projectId) return
            const tabs = s.tabsByProject[projectId] ?? []
            if (tabs.length < 2) return
            const currentId = s.activeTabByProject[projectId]
            const idx = Math.max(
                0,
                tabs.findIndex((t) => t.id === currentId)
            )
            const next = tabs[(idx + dir + tabs.length) % tabs.length]
            s.setActiveTab(projectId, next.id)
        }
    }
})

// Every real change of the main view counts as one open, whatever set it:
// setView, a project switch, a jump to a session, a new tab, Live board,
// review, reopen, restore. Pressing the view already shown is not a change.
useStore.subscribe((s, prev) => {
    if (s.view !== prev.view) trackViewOpen(s.view)
})

/**
 * Keep main's activity watch list in step with the board. Recomputed only when
 * an input changes, and sent only when the list itself does: activity pushes
 * replace `boardTasks` every couple of seconds without changing who is watched.
 * The key starts at "[]", so an empty board never sends anything.
 */
let lastWatchKey = "[]"
function syncBoardWatch(): void {
    const s = useStore.getState()
    const list = boardWatchList(s.boardTasks, s.termAgents, s.projects, useSettings.getState().agents)
    const key = JSON.stringify(list)
    if (key === lastWatchKey) return
    lastWatchKey = key
    // Optional because unit suites stub only the bridge groups they exercise;
    // the preload always exposes it in the app.
    if (typeof window !== "undefined") window.api?.boardActivity?.watch(list)
}
useStore.subscribe((s, prev) => {
    if (s.boardTasks !== prev.boardTasks || s.termAgents !== prev.termAgents || s.projects !== prev.projects) {
        syncBoardWatch()
    }
})
// A preset's command decides whether its cards are watched at all.
useSettings.subscribe((s, prev) => {
    if (s.agents !== prev.agents) syncBoardWatch()
})
