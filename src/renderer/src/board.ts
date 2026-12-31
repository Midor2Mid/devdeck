import { isActivitySummary, type ActivitySummary } from "../../shared/boardActivity"
import type { WatchEntry } from "../../shared/boardWatch"
import { isClaudeCommand } from "../../shared/hookLaunch"

export type BoardColumn = "todo" | "doing" | "review" | "done"

export interface BoardTask {
    id: string
    projectId: string
    /** The task text — sent to the agent verbatim as its prompt on dispatch. */
    title: string
    column: BoardColumn
    /**
     * Free text that rides with the card (an accepted idea's problem / proposal /
     * evidence). Display only: dispatch sends `title` and nothing else, because
     * notes can carry text shaped by web pages and must never become an agent
     * prompt without the user retyping it. Rendered as plain text.
     */
    notes?: string
    /** Linked agent session once dispatched. */
    termId?: string
    /**
     * The agent preset dispatched on this card. Stamped alongside `termId`
     * because it has to outlive it: the pane usually closes before the card is
     * dragged to done, and reading the agent back off a closed pane returns
     * nothing — which left the run ledger's agents column blank on most card
     * rows, one of the seven columns it promises.
     */
    agentId?: string
    /**
     * The project's name as it was at dispatch. Resolving the name from live
     * projects when a run is recorded writes a blank for a project since removed,
     * which renders as an empty cell and collapses every removed project onto one
     * blank entry in the run filter — the opposite of "a removed project's
     * history stays readable".
     */
    projectName?: string
    /** Worktree path if dispatched isolated. */
    worktree?: string
    createdAt: number
    /** When an agent was dispatched on this card — the start of its cost window. */
    dispatchedAt?: number
    /** When it reached done, closing the cost window. Absent while still running. */
    endedAt?: number
    /**
     * Estimated USD this card's agent work cost, and the tokens behind it. Cached
     * on the card because it's derived from transcript files on disk: recomputing
     * on every render would re-read them constantly, and a finished card's cost
     * never changes again.
     */
    cost?: number
    costTokens?: number
    /**
     * Of `costTokens`, those from a model DevDeck has no price for. When it is
     * all of them, `cost` is a zero that means "not priced", not "free".
     */
    costUnpriced?: number
    /**
     * The `dispatchedAt` of the run already written to the run ledger for this
     * card, or absent if none has been. Moving a card out of done clears its
     * endedAt and cost and lets it accrue again, so done → doing → done would
     * otherwise write a SECOND record over [dispatchedAt, laterEnd] — a window
     * that *contains* the first one's rather than being a delta from it — and
     * both would be summable. One ordinary drag, no race needed.
     *
     * It lives on the card rather than in a renderer-module set because it has
     * to be exactly as durable as the thing it guards: a quit empties module
     * state, while workspace.json brings `dispatchedAt` and `termId` straight
     * back. Here it rides to disk with the rest of the card for free.
     *
     * Compared against `dispatchedAt`, not merely checked for presence: a
     * genuine re-dispatch stamps a fresh `dispatchedAt`, which is a new run over
     * a new window, and it does record again.
     */
    recordedFor?: number
    /**
     * The latest activity summary main pushed for this card's agent, counted
     * from `dispatchedAt`. Saved with the card so a restart shows the last known
     * tally instead of nothing; a re-dispatch clears it, because a tally from
     * the previous run is not a claim about the new one.
     */
    activity?: ActivitySummary
}

/** Per-project Task-board switches. Both default to off. */
export interface BoardPrefs {
    /** "Start agents when moved to Doing". */
    autoStart: boolean
    /** Dispatch into a fresh git worktree. */
    worktree: boolean
}

/** The prefs a project has before anyone touched its switches. */
export const DEFAULT_BOARD_PREFS: BoardPrefs = { autoStart: false, worktree: false }

/**
 * `boardPrefs` as read back from workspace.json. A non-object entry is dropped,
 * unknown keys inside an entry are dropped, and anything but a literal `true`
 * reads as off: a corrupt value must never switch on something that spends
 * tokens.
 */
export function restoreBoardPrefs(raw: unknown): Record<string, BoardPrefs> {
    const out: Record<string, BoardPrefs> = {}
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
    for (const [projectId, v] of Object.entries(raw as Record<string, unknown>)) {
        // An own "__proto__" key from JSON.parse would set the prototype here.
        if (projectId === "__proto__") continue
        if (!v || typeof v !== "object" || Array.isArray(v)) continue
        const o = v as Record<string, unknown>
        out[projectId] = { autoStart: o.autoStart === true, worktree: o.worktree === true }
    }
    return out
}

// One definition of "this command is Claude Code", shared with main, which adds
// the hooks `--settings` flag to exactly the lines this matches. Moved to shared
// so the Board's transcript matching and the launch flag cannot disagree.
export { isClaudeCommand }

/**
 * The cards main should tail transcripts for: dispatched cards (a `termId` and a
 * `dispatchedAt`) that are in Doing or whose pane is still open, and only when
 * their agent runs Claude Code. Main cannot tell agent types apart, and a
 * non-Claude card sharing a folder could otherwise claim a Claude transcript.
 *
 * The agent is the preset stamped at dispatch, falling back to the live pane's.
 * `cwd` is the card's worktree, else its project's path; a card whose project
 * is gone has no folder to select and is left out.
 */
export function boardWatchList(
    tasks: BoardTask[],
    termAgents: Record<string, string>,
    projects: { id: string; path: string }[],
    agents: { id: string; command: string }[]
): WatchEntry[] {
    const out: WatchEntry[] = []
    for (const t of tasks) {
        // Typed, not just truthy: cards come back from workspace.json unchecked,
        // and main refuses a list with one malformed entry whole, so a single
        // damaged card would switch activity off for every card.
        if (typeof t.termId !== "string" || !t.termId) continue
        if (typeof t.dispatchedAt !== "number" || !Number.isFinite(t.dispatchedAt) || !t.dispatchedAt) continue
        if (t.worktree !== undefined && typeof t.worktree !== "string") continue
        const live = Object.hasOwn(termAgents, t.termId)
        if (t.column !== "doing" && !live) continue
        const agentId = t.agentId ?? termAgents[t.termId]
        const preset = agents.find((a) => a.id === agentId)
        if (!preset || !isClaudeCommand(preset.command)) continue
        const cwd = t.worktree || projects.find((p) => p.id === t.projectId)?.path
        if (!cwd) continue
        out.push({ cardId: t.id, termId: t.termId, cwd, dispatchedAt: t.dispatchedAt, doing: t.column === "doing" })
    }
    return out
}

/**
 * The window a card's agent work occupies: dispatch → done, or dispatch → now if
 * it hasn't finished. Returns null when the card was never dispatched, which is
 * the case for every card added by hand and never handed to an agent.
 */
export function costWindow(task: BoardTask, now: number): { from: number; to: number } | null {
    if (!task.dispatchedAt) return null
    return { from: task.dispatchedAt, to: task.endedAt ?? now }
}

/**
 * The floor every money figure in DevDeck shares, wherever it is rendered:
 * exactly zero is `$0`, and anything below a cent is `<$0.01` — never `$0.00`,
 * because real per-card spend is often fractions of a cent and a run that cost
 * money must never read as free.
 *
 * Returns null above the floor, where the caller decides how much precision the
 * surface it is rendering into deserves. That is the one thing the app's two
 * money renderings legitimately disagree about, and keeping the floor here means
 * they can never disagree about *this* — which is how the ledger came to render
 * a real $0.004 run as "$0.00" while the board beside it said "<$0.01".
 */
export function costFloor(usd: number): string | null {
    if (usd <= 0) return "$0"
    if (usd < 0.01) return "<$0.01"
    return null
}

/**
 * Compact USD for a dense row — a board card's cost pill, the pipeline bar.
 * Whole dollars above $10, because the reader of a pill wants a
 * magnitude at a glance and the extra two characters cost more than they buy.
 *
 * Not for a headline total: see `ledgerView.formatCostExact`, which keeps cents
 * because a ledger's claim on the user's trust is that it is precise about
 * money.
 */
export function formatCost(usd: number): string {
    return costFloor(usd) ?? (usd < 10 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(0)}`)
}

export const COLUMNS: BoardColumn[] = ["todo", "doing", "review", "done"]

/** What each column is called on screen - its header, and the move buttons' names. */
export const COLUMN_LABEL: Record<BoardColumn, string> = {
    todo: "Todo",
    doing: "Doing",
    review: "Review",
    done: "Done"
}

/** Filter tasks to a project and group them by column (insertion order preserved). */
export function tasksByColumn(tasks: BoardTask[], projectId: string): Record<BoardColumn, BoardTask[]> {
    const out: Record<BoardColumn, BoardTask[]> = { todo: [], doing: [], review: [], done: [] }
    for (const t of tasks) {
        if (t.projectId === projectId) out[t.column].push(t)
    }
    return out
}

/** Stored notes are clipped to this many characters on add. */
export const MAX_NOTES_LENGTH = 4000

/**
 * Cards as read back from workspace.json. Cards written before `notes` existed
 * pass through unchanged; a `notes` of the wrong type (a hand-edited or
 * corrupted file) is dropped rather than rendered, since the card is otherwise
 * fine and the field is optional. An `activity` that fails `isActivitySummary`
 * is dropped the same way. A restored `updatedAt` later than `nowMs` (clock
 * skew, a hand-edited file) is clamped to it: live pushes are clamped in
 * feedActivity, and without this a stored future stamp makes a card read as
 * active forever and sort first.
 */
export function restoreBoardTasks(raw: unknown, nowMs: number = Date.now()): BoardTask[] {
    if (!Array.isArray(raw)) return []
    return raw.map((t) => {
        let card = t as BoardTask
        if (t && typeof t === "object" && "notes" in t && typeof (t as BoardTask).notes !== "string") {
            const { notes: _dropped, ...rest } = t as BoardTask & { notes: unknown }
            void _dropped
            card = rest as BoardTask
        }
        // Same rule for the activity tally: a malformed one is dropped, never
        // rendered as counts it does not hold.
        if (card && typeof card === "object" && "activity" in card && !isActivitySummary(card.activity)) {
            const { activity: _bad, ...rest } = card
            void _bad
            card = rest as BoardTask
        }
        if (card?.activity && card.activity.updatedAt > nowMs) card = { ...card, activity: { ...card.activity, updatedAt: nowMs } }
        return card
    })
}

/**
 * A card title as typed into the rename field: one line, whitespace collapsed.
 * `null` for a blank entry, which keeps the old title - an empty card has
 * nothing for Dispatch to send.
 */
export function cleanCardTitle(raw: string): string | null {
    const t = raw.replace(/\s+/g, " ").trim()
    return t ? t : null
}

/**
 * Put a deleted card back where it was. `at` is its old index in the whole
 * list; clamped, so an undo after other cards changed still lands. A card whose
 * id is already present is not duplicated.
 */
export function reinsertTask<T extends { id: string }>(tasks: T[], task: T, at: number): T[] {
    if (tasks.some((t) => t.id === task.id)) return tasks
    const i = Math.max(0, Math.min(at, tasks.length))
    return [...tasks.slice(0, i), task, ...tasks.slice(i)]
}

/** Split pasted text into task titles, one per non-blank line, stripping list markers. */
export function parseChecklist(text: string): string[] {
    return text
        .split("\n")
        .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)]|\[[ xX]?\])\s*/, "").trim())
        .filter(Boolean)
}

/**
 * What a card's status dot means, in words. The dot's form (dim / pulse / ring /
 * breathe) carries the state visually; this carries it for a tooltip, a screen
 * reader, and anyone who has not memorised four dot shapes.
 *
 * Phrased around what the AGENT is doing, not what the card will do next: a card
 * only advances to Review on evidence that files changed, so "went quiet" and
 * "finished" are different facts and the copy must not blur them.
 */
const STATUS_WORDS: Record<string, string> = {
    working: "Agent is producing output",
    waiting: "Agent went quiet - your move",
    attention: "Agent is asking for you",
    idle: "Agent session is idle",
    // The derived status the card's dot now paints (deckKeyStatus). Every line
    // above describes a RUNNING agent, and the card was labelling a restored or
    // exited session with one of them - "Agent session is idle" for a session
    // with no process at all.
    "not-running": "Agent is not running - open the session to start it again"
}

/**
 * The dot's label, including why a card is still sitting in Doing.
 *
 * `quiet` is a pre-formatted duration ("3m") or "" when unknown. `checkFailed`
 * separates "the agent has done nothing yet" from "we could not tell" - the
 * second was previously silent, so a card could sit in Doing forever with no
 * clue why.
 */
export function cardStatusLabel(
    status: string,
    column: BoardColumn,
    quiet: string,
    checkFailed: boolean,
    hooked = false
): string {
    const parts = [STATUS_WORDS[status] ?? status]
    if (quiet && status !== "working") parts.push(`quiet ${quiet}`)
    // A hooked card does not move on file changes after a quiet spell; it moves
    // when its agent declares `Stop`. Saying "no file changes yet" there would
    // name a rule that is not the one being applied.
    if (column === "doing" && status !== "working" && status !== "not-running" && hooked) {
        parts.push("moves to Review when the agent says its turn has ended")
    } else if (column === "doing" && status !== "working") {
        parts.push(
            checkFailed
                ? "couldn't check for file changes - staying in Doing"
                : "no file changes yet, so it stays in Doing"
        )
    }
    return parts.join(" · ")
}

/**
 * One line that keeps both switches' state in sight while their controls are
 * folded away - the auto-start one spends sessions on a drag, so its state is
 * never hidden. Pure.
 */
export function boardPrefsSummary(prefs: BoardPrefs, noAiAgents = false, empty = false): string {
    // An empty board is the first one a stranger sees, and "Doing starts
    // nothing · shared checkout" defined neither phrase. Said as a sentence
    // until the first card exists; the terse form takes over once the
    // columns are the thing being read.
    if (empty) {
        // Switched on with no preset: the switch is not the fix, and the drop
        // is refused (the card stays in Todo), so neither "does not start"
        // nor "open Dispatch settings" would be true.
        if (prefs.autoStart && noAiAgents) {
            return "Add an AI agent preset in Settings first; until then a card dropped in Doing stays in Todo."
        }
        if (!prefs.autoStart) {
            return "Dragging a card to Doing does not start an agent. Open Dispatch settings to change that."
        }
        return prefs.worktree
            ? "Dragging a card to Doing starts an agent on it, in its own git worktree."
            : "Dragging a card to Doing starts an agent on it, in this project's folder."
    }
    // On, but with no AI preset a drop is refused: say what actually happens.
    const start = !prefs.autoStart
        ? "Doing starts nothing"
        : noAiAgents
          ? "Doing starts nothing (no AI agent preset)"
          : "Doing starts an agent"
    const tree = prefs.worktree ? "own worktree" : "shared checkout"
    return `${start} · ${tree}`
}

/**
 * What an empty column says. Nothing moves a card on its own except a start
 * from Doing, so Review and Done describe your move, not an automatic one. Pure.
 */
export function emptyColumnHint(col: BoardColumn, autoStart: boolean, noAiAgents = false): string | null {
    if (col === "doing") return autoStart && !noAiAgents ? "Drag a card here to start an agent on it." : "Drag a card here when work starts."
    if (col === "review") return "Move a card here when its work needs your eyes."
    if (col === "done") return "Finished cards go here."
    return null
}
