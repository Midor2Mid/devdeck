/**
 * What a Task-board card says about its agent's activity: the strings and the
 * segment kinds, with no React in sight so every row of the UI spec
 * (docs/superpowers/specs/2026-12-16-board-activity-ui.md §4) is a node test.
 *
 * The rule throughout: a line is built only from a fact the summary carries.
 * An absent summary is never rendered as zero, and a quiet agent is never
 * called "thinking" — a two-minute test run writes nothing to the transcript
 * until it returns, so silence alone cannot tell the two apart.
 */
import type { ActivityPhase, ActivitySummary } from "../../shared/boardActivity"
import type { BoardColumn, BoardTask } from "./board"
import { COLUMNS, COLUMN_LABEL, isClaudeCommand } from "./board"
import type { DeckKeyStatus } from "./deck"
import type { Verdict } from "./tileState"
import { VERDICT_WORD } from "./sessionSummary"
import type { IconName } from "./components/Icon"
import { relTime } from "./missionTail"

/** Past this much transcript silence a working card shows how long it has been quiet. */
export const QUIET_MS = 20_000

const PHASE_VERB: Record<ActivityPhase, string> = {
    reading: "Reading",
    editing: "Editing",
    running: "Running",
    testing: "Checking",
    thinking: ""
}

const PHASE_MARK: Record<ActivityPhase, IconName | null> = {
    reading: "bookOpen",
    editing: "pencil",
    running: "terminal",
    testing: "activity",
    // Never set by the summarizer, and the UI does not claim it: no mark.
    thinking: null
}

/** `<1m`, `14m`, `1h 20m` — minute resolution, so it does not tick every second. */
export function formatElapsed(ms: number): string {
    if (ms < 60_000) return "<1m"
    const mins = Math.floor(ms / 60_000)
    if (mins < 60) return `${mins}m`
    return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

/**
 * `lastAction` as the summarizer produced it, with one remap: a test or build
 * runs under the `testing` phase, and "Running tsc" there reads as "Checking
 * tsc". An empty action falls back to the phase's verb.
 */
export function actionText(a: ActivitySummary): string {
    if (!a.lastAction) return PHASE_VERB[a.phase]
    if (a.phase === "testing" && a.lastAction.startsWith("Running ")) {
        return "Checking " + a.lastAction.slice("Running ".length)
    }
    return a.lastAction
}

/** The scanning mark for a phase; it repeats the verb, so it is never the only carrier. */
export function phaseMark(phase: ActivityPhase): IconName | null {
    return PHASE_MARK[phase]
}

function noToolCalls(a: ActivitySummary): boolean {
    return a.edits + a.commands + a.reads === 0 && a.lastAction === ""
}

/** True for the derived statuses that are blocked on you (StatusFlag's two words). */
function blocked(status: DeckKeyStatus | undefined): boolean {
    return status === "attention" || status === "waiting"
}

export type NowLine =
    /** `No tool calls yet`, after the StatusFlag when `flag`. */
    | { kind: "empty"; flag: boolean }
    /** The agent is working: mark + text, plus ` · 35s` once it has been quiet past QUIET_MS. */
    | { kind: "working"; mark: IconName | null; text: string; quiet: string | null; tip: string | undefined }
    /** Not working: StatusFlag when `flag`, then `Last: <text>` (omitted when text is empty). */
    | { kind: "last"; flag: boolean; text: string }

/** The Doing card's first line, from the summary and the derived status the dot paints. */
export function nowLine(a: ActivitySummary, status: DeckKeyStatus | undefined, now: number): NowLine {
    const flag = blocked(status)
    if (noToolCalls(a)) return { kind: "empty", flag: status === "working" ? false : flag }
    const text = actionText(a)
    if (status !== "working") return { kind: "last", flag, text }
    // updatedAt 0 means nothing has happened yet; quietness is measured from an action.
    const quietFor = a.updatedAt > 0 && now - a.updatedAt > QUIET_MS ? relTime(now, a.updatedAt) : ""
    return {
        kind: "working",
        mark: phaseMark(a.phase),
        text,
        quiet: quietFor ? ` · ${quietFor}` : null,
        tip: quietFor ? `No tool call for ${quietFor}. Last action: ${text}.` : undefined
    }
}

const NO_MATCH_TIP =
    "DevDeck shows activity once it can match this card to exactly one Claude Code transcript. It does not guess between two sessions that started in the same folder."

/**
 * A Doing card with no summary. Each absence gets its own line: nobody
 * dispatched it, its agent preset is gone, its agent is not one we can read,
 * or we have not matched its transcript. `agentCommand` is the dispatched
 * preset's command, undefined when that preset no longer exists — such a card
 * is not watched (boardWatchList needs the preset), and calling it "not Claude
 * Code" would be a guess. "Yet" only while the agent is working: an agent that
 * has stopped writes nothing new for a match to arrive from.
 */
export function noSummaryLine(
    task: BoardTask,
    agentCommand: string | undefined,
    status: DeckKeyStatus | undefined
): { text: string; tip?: string } | null {
    if (!task.dispatchedAt) return { text: "No agent started" }
    if (agentCommand === undefined) return { text: "Activity unavailable: this card's agent is no longer known" }
    // Only while the agent works: on a card that has stopped, a sentence about
    // what DevDeck cannot read crowded out what the agent IS (the card flag),
    // which is the one thing a stopped card has to say.
    if (!isClaudeCommand(agentCommand))
        return status === "working" ? { text: "Activity is shown for Claude Code agents only" } : null
    return { text: status === "working" ? "No transcript matched yet" : "No transcript matched", tip: NO_MATCH_TIP }
}

export type TallySegment =
    | { kind: "partial"; text: "at least" }
    | { kind: "files"; n: number; words: string }
    | { kind: "commands"; n: number; words: string }
    | { kind: "check"; result: "passed" | "failed" | null; text: string }
    | { kind: "elapsed"; text: string; tip: string }

function plural(n: number, one: string, many: string): string {
    return n === 1 ? one : many
}

/**
 * The tally line's segments in display order. In Doing a null check is left
 * out (one may still run) and elapsed runs to now; elsewhere a null check says
 * `no check run` and elapsed is dispatch to the agent's last recorded action
 * (not endedAt, which includes time the card sat in review).
 */
export function tallySegments(
    a: ActivitySummary,
    column: BoardColumn,
    dispatchedAt: number | undefined,
    now: number
): TallySegment[] {
    const out: TallySegment[] = []
    if (a.partial) out.push({ kind: "partial", text: "at least" })
    out.push({ kind: "files", n: a.files, words: plural(a.files, "file edited", "files edited") })
    out.push({ kind: "commands", n: a.commands, words: plural(a.commands, "command", "commands") })
    if (a.lastCheck === "passed") out.push({ kind: "check", result: "passed", text: "check passed" })
    else if (a.lastCheck === "failed") out.push({ kind: "check", result: "failed", text: "check failed" })
    else if (column !== "doing") out.push({ kind: "check", result: null, text: "no check run" })
    // Labelled, because a bare "33m" next to counts reads as anything from
    // "ago" to "left". Doing runs to now; elsewhere it is a span that ended at
    // the agent's last recorded action, so it "took" that long.
    if (dispatchedAt) {
        if (column === "doing") {
            const span = formatElapsed(Math.max(0, now - dispatchedAt))
            out.push({ kind: "elapsed", text: `running ${span}`, tip: `Dispatched ${span} ago` })
        } else if (a.updatedAt > dispatchedAt) {
            out.push({
                kind: "elapsed",
                text: `took ${formatElapsed(a.updatedAt - dispatchedAt)}`,
                tip: "From dispatch to the agent's last recorded action"
            })
        }
    }
    return out
}

/** One segment's visible text. */
export function segmentText(s: TallySegment): string {
    return s.kind === "files" || s.kind === "commands" ? `${s.n} ${s.words}` : s.text
}

/** The tally as plain text, segments two spaces apart (the UI uses a gap, not a glyph). */
export function tallyText(segments: TallySegment[]): string {
    return segments.map(segmentText).join("  ")
}

/** The strip's one `data-tip`, built from the summary only. */
export function stripTip(a: ActivitySummary, now: number): string {
    const lines: string[] = []
    const text = actionText(a)
    if (text) lines.push(text)
    lines.push(
        `${a.files} ${plural(a.files, "file", "files")} edited (${a.edits} ${plural(a.edits, "edit", "edits")})` +
            ` · ${a.commands} ${plural(a.commands, "command", "commands")}` +
            ` · ${a.reads} ${plural(a.reads, "read", "reads")}`
    )
    lines.push(
        a.lastCheck === "passed"
            ? "Last check passed"
            : a.lastCheck === "failed"
              ? "Last check failed"
              : "No test or build has finished"
    )
    if (a.updatedAt > 0) {
        const rel = relTime(now, a.updatedAt)
        lines.push(rel === "now" ? "Updated just now" : `Updated ${rel} ago`)
    }
    if (a.partial) lines.push("Counts are a floor: the transcript was too large to read in full after a restart.")
    return lines.join("\n")
}

/**
 * The forward button's name and tip. It says WHERE - "Move forward" did not -
 * and, with the switch on, the same button does two different things from
 * Todo, so it names which one this card will get.
 */
export function forwardTip(task: BoardTask, autoStart: boolean): string {
    const next = COLUMNS[COLUMNS.indexOf(task.column) + 1]
    const to = next ? `Move to ${COLUMN_LABEL[next]}` : "Move forward"
    if (task.column !== "todo" || !autoStart) return to
    return task.dispatchedAt ? `${to}. It already ran, so no agent starts.` : `${to} and start the agent`
}

/** The back button's name and tip: the column it moves the card to. */
export function backTip(task: BoardTask): string {
    const prev = COLUMNS[COLUMNS.indexOf(task.column) - 1]
    return prev ? `Move back to ${COLUMN_LABEL[prev]}` : "Move back"
}

/** What a card's foot says its agent IS, after the dot. */
export interface CardFlag {
    /** `blocked` is StatusFlag's two words; `stalled` and `dead` are the board's own. */
    kind: "blocked" | "stalled" | "dead"
    text: string
}

/**
 * The word beside a Doing / Review card's dot (ux 2026-12-30 #2).
 *
 * The board is a surface with no nag channel - no breathing key, no wants-you
 * flag - so DESIGN's blocked-on-you rule applies: a 6px mark is not enough, it
 * takes a word. And the board is the reason a silent session counts as
 * stalled at all (`awaitedTermIds`), so it is the last place that may leave
 * the stall unsaid; it used to show a diamond and "Activity is shown for
 * Claude Code agents only". `verdict` is the store's tally for the card's
 * session (`sessionTallies`), the same one the deck strip and Mission count.
 *
 * `null` when the session is working or resting: the marker only ever adds.
 */
export function cardFlag(verdict: Verdict | undefined, silentFor: string): CardFlag | null {
    if (verdict === "needs-you" || verdict === "waiting") return { kind: "blocked", text: VERDICT_WORD[verdict] }
    if (verdict === "stalled")
        return { kind: "stalled", text: silentFor ? `${VERDICT_WORD.stalled} · silent ${silentFor}` : VERDICT_WORD.stalled }
    if (verdict === "not-running") return { kind: "dead", text: VERDICT_WORD["not-running"] }
    return null
}

/**
 * The card's Jump, named for what it will do. With nothing running behind
 * the card, Jump lands on a pane whose only control is its Start gate, so the
 * button says that.
 */
export function jumpLabel(verdict: Verdict | undefined): string {
    return verdict === "not-running" ? "Open to start" : "Jump"
}
