/**
 * Live activity for a Task-board card, summarised from an agent's transcript.
 *
 * Pure: no electron, no fs. A main-process watcher feeds it chunks of
 * transcript text (JSONL) and pushes the resulting `ActivitySummary` to the
 * renderer. Only counts, a phase and a short `lastAction` leave this module:
 * never a full path, never command arguments past the first two words, never
 * agent prose.
 */
import { cleanLine } from "./safeText"
import { emptyUsage, foldUsageRow, isCardUsage, type CardUsage, type CountedMessage } from "./cardUsage"

/** What the agent is doing now. `thinking` is derived by the UI from a stale `updatedAt`, never set here. */
export type ActivityPhase = "reading" | "editing" | "testing" | "running" | "thinking"

/** The data a card shows. */
export interface ActivitySummary {
    phase: ActivityPhase
    /** A verb plus a basename or the command's first two words; <= 60 chars. */
    lastAction: string
    edits: number
    commands: number
    reads: number
    /** Distinct files edited. */
    files: number
    /** Result of the latest test/build command, or null if none finished yet. */
    lastCheck: "passed" | "failed" | null
    /** True when the transcript was too large to read in full (set by the watcher). */
    partial: boolean
    /**
     * Timestamp of the latest counted transcript entry (epoch ms), never the
     * time it was read: a rebuild after a restart must give the same value, or
     * the frozen "took" figure on a filed card would grow with every launch.
     */
    updatedAt: number
    /**
     * Tokens and estimated cost of this card's own session, counted from
     * `dispatchedAt`. Absent until the matched transcript has carried at least
     * one usage row, so a card with no matched session shows nothing at all.
     * Undercounts (never overcounts) when `partial` is set: the skipped head
     * of the transcript is not in it.
     */
    usage?: CardUsage
}

/** The internal accumulator behind a summary. */
export interface ActivityState {
    summary: ActivitySummary
    /** Distinct edited file paths (internal; only the count is exposed). */
    files: Set<string>
    /** tool_use id -> whether that call was a test/build command. */
    pending: Map<string, { check: boolean }>
    /** Trailing text of the last chunk that did not end in a newline. */
    carry: string
    /**
     * A line outgrew MAX_CARRY and was dropped: ignore text up to the next
     * newline. Without this the rest of that line was parsed as a line of its
     * own, so whatever an oversized entry ended with could be counted.
     */
    skip: boolean
    /** Running usage total; copied into `summary.usage` once a row has counted. */
    usage: CardUsage
    /** Recent message identities, for folding a streamed message's repeated rows. */
    seen: Map<string, CountedMessage>
}

const PHASES: Record<ActivityPhase, true> = { reading: true, editing: true, testing: true, running: true, thinking: true }
const MAX_ACTION = 60
/** A line this long without a newline is not a line we want to keep buffering. */
const MAX_CARRY = 2_000_000
/** Longest command prefix examined for display. */
const MAX_CMD = 200
/** Longest command prefix examined for check detection. */
const MAX_CHECK_CMD = 500

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"])
const SHELL_TOOLS = new Set(["Bash", "PowerShell"])
const READ_TOOLS = new Set(["Read", "Grep", "Glob"])

/** A command (or a segment after `&&`, `;`, `|`) that runs tests, a build or a typecheck. */
const CHECK_RE =
    /(?:^|[;&|]\s*)(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|typecheck)|npx\s+(?:vitest|jest|tsc)|pytest|go\s+test|cargo\s+(?:test|build)|dotnet\s+(?:test|build))(?![\w-])/

/** An empty accumulator. */
export function emptyActivity(): ActivityState {
    return {
        summary: { phase: "reading", lastAction: "", edits: 0, commands: 0, reads: 0, files: 0, lastCheck: null, partial: false, updatedAt: 0 },
        files: new Set(),
        pending: new Map(),
        carry: "",
        skip: false,
        usage: emptyUsage(),
        seen: new Map()
    }
}

/** True for a test, build or typecheck command. */
export function isCheckCommand(cmd: string): boolean {
    return CHECK_RE.test(cmd.trim())
}

/** Validator for persisted summaries. */
export function isActivitySummary(v: unknown): v is ActivitySummary {
    if (typeof v !== "object" || v === null) return false
    const o = v as Record<string, unknown>
    const count = (x: unknown): boolean => typeof x === "number" && Number.isInteger(x) && x >= 0
    return (
        typeof o.phase === "string" &&
        Object.hasOwn(PHASES, o.phase) &&
        typeof o.lastAction === "string" &&
        // Only what `action()` can produce: capped and already clean. This is
        // the gate for both main's push and workspace.json restore.
        o.lastAction.length <= MAX_ACTION &&
        cleanLine(o.lastAction) === o.lastAction &&
        count(o.edits) &&
        count(o.commands) &&
        count(o.reads) &&
        count(o.files) &&
        (o.lastCheck === "passed" || o.lastCheck === "failed" || o.lastCheck === null) &&
        typeof o.partial === "boolean" &&
        typeof o.updatedAt === "number" &&
        Number.isFinite(o.updatedAt) &&
        (o.usage === undefined || isCardUsage(o.usage))
    )
}

/** Last path segment, splitting on both slashes. */
function basename(p: string): string {
    const parts = p.split(/[\\/]/).filter(Boolean)
    return parts.length ? parts[parts.length - 1] : ""
}

/** Verb + text, cleaned and capped. */
function action(verb: string, rest: string): string {
    // Cut, then drop what the cut can leave: half a surrogate pair, or a space.
    // The result must still pass isActivitySummary, which checks it is clean.
    return cleanLine(rest ? `${verb} ${rest}` : verb)
        .slice(0, MAX_ACTION)
        .replace(/[\ud800-\udbff]$/, "")
        .trimEnd()
}

/** A leading `KEY=VAL` (value bare or quoted) or a wrapper word that is not the program. */
const CMD_PREFIX = /^\s*(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)|(?:env|export|sudo|time|nohup|command))(?=\s|$)/
const PROGRAM_RE = /^[A-Za-z0-9._-]{1,40}$/
/** A plain subcommand (test, status, run, build). No digits, so a token-like word never qualifies. */
const SUBCOMMAND_RE = /^[a-z][a-z_-]{0,24}$/

/**
 * What to show of a command: an allow-list, not a scrub. The program (basename
 * of the first word after env assignments) if it looks like a program name,
 * plus the next word only if it looks like a plain subcommand. Anything else
 * (paths, URLs, flags, quoted text, tokens) is never shown.
 */
function commandWords(cmd: string): string {
    // Bound the work: only the head of a command is ever shown.
    let rest = cleanLine(cmd.slice(0, MAX_CMD))
    for (let m = CMD_PREFIX.exec(rest); m; m = CMD_PREFIX.exec(rest)) rest = rest.slice(m[0].length)
    const [first = "", second = ""] = rest.trim().split(" ")
    // A quoted program path can hold a space ("C:\Users\Jane Doe\..."), so its
    // first word ends mid-path and its basename would be a directory name. A
    // leading "-" is a wrapper's flag (`sudo -u alice`), not a program.
    if (/^["'-]/.test(first)) return "a command"
    const program = basename(first)
    if (!PROGRAM_RE.test(program)) return "a command"
    return SUBCOMMAND_RE.test(second) ? `${program} ${second}` : program
}

function str(v: unknown): string {
    return typeof v === "string" ? v : ""
}

/** Apply one tool_use block, stamped `ts` in the transcript, to the (already cloned) state. */
function applyToolUse(s: ActivityState, block: Record<string, unknown>, ts: number): void {
    const name = str(block.name)
    const input = typeof block.input === "object" && block.input !== null ? (block.input as Record<string, unknown>) : {}
    const sum = s.summary
    if (EDIT_TOOLS.has(name)) {
        const path = str(input.file_path) || str(input.notebook_path)
        sum.edits++
        if (path) s.files.add(path)
        sum.files = s.files.size
        sum.phase = "editing"
        sum.lastAction = action("Editing", basename(path))
    } else if (SHELL_TOOLS.has(name)) {
        const cmd = str(input.command)
        const check = isCheckCommand(cmd.slice(0, MAX_CHECK_CMD))
        sum.commands++
        sum.phase = check ? "testing" : "running"
        sum.lastAction = action("Running", commandWords(cmd))
        if (typeof block.id === "string") s.pending.set(block.id, { check })
    } else if (READ_TOOLS.has(name)) {
        sum.reads++
        sum.phase = "reading"
        // Only Read names a file; a Grep/Glob pattern could be anything.
        sum.lastAction = name === "Read" ? action("Reading", basename(str(input.file_path))) : "Searching"
    } else {
        sum.lastAction = action("Using", name)
    }
    sum.updatedAt = ts
}

/** Apply one tool_result block: only a test/build result changes `lastCheck`. */
function applyToolResult(s: ActivityState, block: Record<string, unknown>, ts: number): void {
    const id = str(block.tool_use_id)
    const call = s.pending.get(id)
    if (!call) return
    s.pending.delete(id)
    if (call.check) s.summary.lastCheck = block.is_error === true ? "failed" : "passed"
    s.summary.updatedAt = ts
}

/** Parse one complete transcript line into the state. */
function applyLine(s: ActivityState, line: string, sinceMs: number, nowMs: number): void {
    // Cheap guard: only tool_use / tool_result lines, and lines carrying a
    // usage block, can matter. Everything else is skipped without a parse.
    const toolish = line.includes("tool_use") || line.includes("tool_result")
    const usageish = line.includes('"usage"')
    if (!toolish && !usageish) return
    let obj: unknown
    try {
        obj = JSON.parse(line)
    } catch {
        return
    }
    if (typeof obj !== "object" || obj === null) return
    const rec = obj as Record<string, unknown>
    const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN
    if (!Number.isFinite(ts)) return
    // Before dispatch is not this card's work: a resumed session copies older
    // history into the new file with its original timestamps.
    if (ts < sinceMs) return
    // Usage does not move `updatedAt`: that stamp means "the agent acted", and
    // a reply with no tool call has always left it alone.
    if (usageish && rec.type === "assistant" && foldUsageRow(s.usage, s.seen, rec)) {
        s.summary.usage = { ...s.usage }
    }
    if (!toolish) return
    const msg = rec.message
    const content = typeof msg === "object" && msg !== null ? (msg as Record<string, unknown>).content : undefined
    if (!Array.isArray(content)) return
    for (const b of content) {
        if (typeof b !== "object" || b === null) continue
        const block = b as Record<string, unknown>
        if (rec.type === "assistant" && block.type === "tool_use") applyToolUse(s, block, Math.min(ts, nowMs))
        else if (rec.type === "user" && block.type === "tool_result") applyToolResult(s, block, Math.min(ts, nowMs))
    }
}

/**
 * Append a chunk of transcript text and fold its complete lines into the
 * summary. The trailing partial line is carried to the next call. Entries
 * stamped before `sinceMs` are ignored. `updatedAt` comes from the entries
 * themselves, so the same text always yields the same summary. An entry dated
 * after `nowMs` (clock skew, bad data) is clamped to it, so it cannot make a
 * card look live forever or sort first; omit `nowMs` and nothing is clamped
 * (tests, replays). Returns a new
 * state; the input is not mutated.
 */
export function feedActivity(
    state: ActivityState,
    chunk: string,
    sinceMs: number,
    nowMs: number = Infinity
): ActivityState {
    const next: ActivityState = {
        summary: { ...state.summary },
        files: new Set(state.files),
        pending: new Map(state.pending),
        carry: "",
        skip: false,
        usage: { ...state.usage },
        seen: new Map(state.seen)
    }
    let text = state.carry + chunk
    if (state.skip) {
        // Still inside the dropped line (carry is empty while skipping).
        const nl = chunk.indexOf("\n")
        if (nl === -1) return { ...next, skip: true }
        text = chunk.slice(nl + 1)
    }
    const lines = text.split("\n")
    const tail = lines.pop() ?? ""
    if (tail.length > MAX_CARRY) next.skip = true
    else next.carry = tail
    for (const line of lines) applyLine(next, line, sinceMs, nowMs)
    return next
}
