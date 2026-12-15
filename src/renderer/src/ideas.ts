/**
 * View-model helpers for the Ideas screen (docs/superpowers/specs/2026-12-15-ideas-screen-ui.md).
 *
 * Pure: no React, no store, no window.api, so every rule the screen shows can be
 * tested in node. The two rules that must never drift are here and nowhere else:
 * which state a report is in (it calls the shared `reportOutcome`, the same
 * function main uses for the picker's suffix), and whether a rank or a ruling
 * exists (read from the stage's status, never from the placeholder values main
 * writes into a finalist when the review or the direction check didn't finish).
 */
import {
    reportOutcome,
    type Brief,
    type DecisionRec,
    type Finalist,
    type IdeaModel,
    type IdeaSize,
    type IdeasListEntry,
    type IdeasReport,
    type IdeasStatus,
    type Lens,
    type StageName,
    type StageStatus
} from "../../shared/ideas"
import { MAX_NOTES_LENGTH } from "./board"
import { cleanText, cleanTitle } from "../../shared/safeText"

// ---------------------------------------------------------------------------
// Formats

/** `Dec 16, 09:14` in the user's locale, 24-hour. For text that is kept (card notes), never "Today". */
export function fmtAbs(ms: number): string {
    return new Date(ms).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    })
}

/** `Dec 16`. */
export function fmtDay(ms: number): string {
    return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/** `Today, 09:14` when `ms` falls on `now`'s local day, else `Dec 16, 09:14`. */
export function fmtWhen(ms: number, now: number): string {
    const a = new Date(ms)
    const b = new Date(now)
    if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()) {
        return "Today, " + a.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    }
    return fmtAbs(ms)
}

/** `45s` / `4m` / `1h 5m`. Seconds are dropped past a minute: this is a receipt, not a stopwatch. */
export function fmtDur(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000))
    if (s < 60) return `${s}s`
    const m = Math.floor(s / 60)
    if (m < 60) return `${m}m`
    return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** `940` / `1.2k` / `182k` / `1.4M`. No `~`: token counts are receipts. */
export function fmtTok(n: number): string {
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M"
    if (n >= 10_000) return Math.round(n / 1000) + "k"
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k"
    return String(n)
}

const MODEL_LABEL: Record<IdeaModel, string> = { sonnet: "Sonnet", opus: "Opus", haiku: "Haiku" }
/** `Sonnet` / `Opus` / `Haiku`; an unknown value is shown as written rather than guessed at. */
export function modelLabel(m: string): string {
    return MODEL_LABEL[m as IdeaModel] ?? m
}

/** Card class line words: words, not S/M/L. */
export const SIZE_WORD: Record<IdeaSize, string> = { S: "SMALL", M: "MEDIUM", L: "LARGE" }
export const LENS_WORD: Record<Lens, string> = {
    friction: "FRICTION",
    manual: "REPEATED WORK",
    market: "MARKET",
    subtraction: "SUBTRACTION"
}

// ---------------------------------------------------------------------------
// Accept / Later

/**
 * The notes' Evidence block. With the report's brief, one line per item and
 * each cited observation's text, so the card still says what the evidence was
 * after the report is gone; without it (an older report), the ids as before.
 */
function evidenceNotes(ev: string[], brief: Brief | undefined): string {
    const v = evidenceView(ev, brief)
    if (v.observed.length === 0) return `Evidence: ${ev.join(", ")}`
    const text = new Map(v.observed.map((o) => [o.id, o.text]))
    const lines = ev
        .filter((e): e is string => typeof e === "string")
        .map((e) => {
            const kind = /^U\d+$/.test(e) ? "Usage signal " : /^C\d+$/.test(e) ? "From your conversations " : ""
            const t = text.get(e)
            return `- ${kind}${e}${t ? `: ${t}` : ""}`
        })
    return ["Evidence:", ...lines].join("\n")
}

/**
 * The Task-board card an accepted idea becomes. The title is the idea's own,
 * unedited: decisions are keyed by a hash of lens + title, and dispatch sends
 * only the title. Notes are display-only on the card, clipped to the board's cap.
 * The report date is absolute because the note outlives "today".
 * Title and notes are cleaned again here (main's parser already does it): a
 * report on disk may predate that, and the title is typed into an agent on
 * dispatch, so control bytes and a leading CLI sigil must not reach the card.
 */
export function acceptToCard(f: Finalist, report: Pick<IdeasReport, "finishedAt" | "brief">): { title: string; notes: string } {
    const notes = [
        `Problem: ${f.problem}`,
        `Proposal: ${f.proposal}`,
        evidenceNotes(f.evidence, report.brief),
        `From the Ideas report of ${fmtAbs(report.finishedAt)}.`
    ].join("\n\n")
    return { title: cleanTitle(f.title), notes: cleanText(notes).slice(0, MAX_NOTES_LENGTH) }
}

/** The newest decision per idea. Main already keeps one per id; this stays right if that ever changes. */
export function latestDecisions(recs: DecisionRec[]): Map<string, DecisionRec> {
    const m = new Map<string, DecisionRec>()
    for (const d of recs) {
        const cur = m.get(d.ideaId)
        if (!cur || d.at >= cur.at) m.set(d.ideaId, d)
    }
    return m
}

/**
 * The "Saved for later" rows: ideas whose current decision is `later`, from a
 * report other than the one shown (those appear as collapsed cards instead).
 * An idea later accepted or dismissed is gone, because only its newest decision counts.
 */
export function laterItems(recs: DecisionRec[], shownReportId: string | undefined): DecisionRec[] {
    return [...latestDecisions(recs).values()]
        .filter((d) => d.decision === "later" && d.reportId !== shownReportId)
        .sort((a, b) => b.at - a.at)
}

/**
 * What one press of Accept does. Once the card is on a board (`added`), a
 * retry only records the decision again: adding the card a second time would
 * leave duplicates every time decide() fails (e.g. decisions.json unreadable).
 */
export function acceptPlan<P extends { id: string; name: string }>(
    added: P | undefined,
    target: P | undefined
): { addCard: boolean; project: P } | null {
    if (added) return { addCard: false, project: added }
    return target ? { addCard: true, project: target } : null
}

/** First project named `devdeck`, case-insensitively. */
export function findDevdeckProject<P extends { name: string }>(projects: P[]): P | undefined {
    return projects.find((p) => p.name.trim().toLowerCase() === "devdeck")
}

// ---------------------------------------------------------------------------
// Status line and the state resolver

/** What the renderer remembers about the user's last Generate click. */
export type Attempt =
    | { kind: "started" }
    | { kind: "refused"; reason: "claude-missing" | "claude-unsupported" | "running" | "locked" | "other" }
    | { kind: "cancelled" }
    | { kind: "no-report" }

const AGENT_FREE: StageName[] = ["gather", "leak"]
const agentStages = (r: IdeasReport) => r.stages.filter((s) => s && !AGENT_FREE.includes(s.stage) && s.status !== "skipped")

/**
 * The status line's text (spec §4). Empty when there is nothing true to say
 * (never run, claude known): state A's block carries that frame.
 */
export function statusLine(
    s: IdeasStatus,
    shown: IdeasReport | undefined,
    o: { isLatest: boolean; cancelling: boolean; now: number }
): string {
    if (s.running) return o.cancelling ? "Cancelling…" : "Generating ideas…"
    if (!shown) return s.claude === "unknown" ? "Checking for Claude Code…" : ""
    const agents = agentStages(shown)
    // A stage that ran without reporting a count makes the total a floor, and
    // a floor of nothing is not a count at all: "at least 0" says nothing true.
    const floor = agents.some((x) => typeof x.tokens !== "number")
    const tok = typeof shown.tokens === "number" ? shown.tokens : 0
    const tokens = !floor ? `${fmtTok(tok)} tokens` : tok > 0 ? `at least ${fmtTok(tok)} tokens` : "token count unavailable"
    return [
        `${o.isLatest ? "Last run" : "Report from"} ${fmtWhen(shown.finishedAt, o.now)}`,
        `${agents.length} agent${agents.length === 1 ? "" : "s"}`,
        fmtDur(shown.finishedAt - shown.startedAt),
        tokens,
        modelLabel(shown.model)
    ].join(" · ")
}

/** The sentence the status line shows as the answer to a click, or null when a state block carries it. */
export function attemptSentence(a: Attempt | null, claude?: IdeasStatus["claude"]): string | null {
    if (!a) return null
    switch (a.kind) {
        case "started":
            return null
        case "cancelled":
            return "Cancelled. No report was made."
        case "no-report":
            if (noClaude(claude)) return null
            return "The run stopped without writing a report. DevDeck logged the error name only, so there is nothing more to show."
        case "refused":
            if (a.reason === "claude-missing" || a.reason === "claude-unsupported") return null
            if (a.reason === "running") return "A run is already going."
            if (a.reason === "locked") return "Couldn't start: another DevDeck window is already generating ideas."
            return "Couldn't start a run."
    }
}

/** Spec §6's states; `none` = running with nothing to show yet. */
export type ViewState = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "none"

const SIGNED_OUT = "claude is not signed in"

/** True when claude can't be used: not on PATH, or an npm install DevDeck couldn't start without a shell. */
export function noClaude(claude: IdeasStatus["claude"] | undefined): boolean {
    return claude === "missing" || claude === "unsupported"
}

/** True when the last click ended because claude wasn't found or couldn't be started. */
export function clickFoundNoClaude(a: Attempt | null, claude: IdeasStatus["claude"]): boolean {
    if (!a) return false
    if (a.kind === "refused" && (a.reason === "claude-missing" || a.reason === "claude-unsupported")) return true
    return a.kind === "no-report" && noClaude(claude)
}

/**
 * Resolve the shown report's state, first match wins (spec §6). C/E/F/G/H come
 * from the shared `reportOutcome`, so the body can never disagree with the
 * picker; D only refines "failed".
 */
export function ideasViewState(s: IdeasStatus, shown: IdeasReport | undefined, a: Attempt | null): ViewState {
    if (!shown) {
        if (noClaude(s.claude) || clickFoundNoClaude(a, s.claude)) return "B"
        return s.running ? "none" : "A"
    }
    if (clickFoundNoClaude(a, s.claude)) return "B"
    switch (reportOutcome(shown)) {
        case "stopped":
            return "C"
        case "failed":
            return shown.stages.some((x) => x?.note === SIGNED_OUT) ? "D" : "E"
        case "empty":
            return "F"
        case "partial":
            return "G"
        case "complete":
            return "H"
    }
}

/** A picker option (spec §9): `{when} · {outcome}`, `Latest · ` on the newest. */
export function pickerLabel(e: IdeasListEntry, isLatest: boolean, now: number): string {
    const n = e.finalists
    const ideas = `${n} idea${n === 1 ? "" : "s"}`
    const suffix =
        e.outcome === "stopped"
            ? "stopped for privacy"
            : e.outcome === "failed"
              ? "failed"
              : e.outcome === "empty"
                ? "no ideas"
                : e.outcome === "partial"
                  ? `${ideas}, incomplete`
                  : ideas
    return `${isLatest ? "Latest · " : ""}${fmtWhen(e.finishedAt, now)} · ${suffix}`
}

/**
 * State C's variables from the leak stage note (`"2 private name(s) in the
 * usage section"`). State C is legacy: only reports written before the leak
 * check switched to redact-and-continue (2026-12-15) have a failed leak stage. The leaked term itself is never stored, so neither is shown.
 * `section: null` means the note couldn't be read: the copy drops the section.
 */
export function leakCopy(note: string | undefined): { section: string | null; names: string } {
    if (!note) return { section: null, names: "names" }
    const sec = /in the (usage and conversations|usage|conversations) section/.exec(note)
    const cnt = /^(\d+) private/.exec(note)
    const n = cnt ? Number(cnt[1]) : NaN
    return {
        section: sec ? sec[1] : null,
        names: n === 1 ? "a name" : n > 1 ? `${n} names` : "names"
    }
}

// ---------------------------------------------------------------------------
// Card pieces

export interface EvidenceUrl {
    url: string
    host: string
    path: string
}

/** One cited observation whose text the report kept. */
export interface ObservedEvidence {
    id: string
    kind: "usage" | "conversations"
    text: string
}

/** id -> text from a report's brief, read defensively: the report is a file on disk. */
function briefTexts(brief: Brief | undefined): Map<string, string> {
    const m = new Map<string, string>()
    if (!brief || typeof brief !== "object") return m
    for (const section of [brief.usage, brief.conversations]) {
        if (!Array.isArray(section)) continue
        for (const o of section) {
            if (o && typeof o.id === "string" && typeof o.text === "string") m.set(o.id, o.text)
        }
    }
    return m
}

/**
 * Split an idea's evidence (spec §7.2). A cited observation whose text the
 * report kept (`brief`, reports since 2026-12-15) goes to `observed`; one it
 * did not keep stays an id in `usage` / `conversations`. A URL is a link only
 * when it parses as http(s) with a host; anything else, including
 * `javascript:`, is plain text.
 */
export function evidenceView(
    ev: string[],
    brief?: Brief
): { observed: ObservedEvidence[]; usage: string[]; conversations: string[]; urls: EvidenceUrl[]; other: string[] } {
    const out = {
        observed: [] as ObservedEvidence[],
        usage: [] as string[],
        conversations: [] as string[],
        urls: [] as EvidenceUrl[],
        other: [] as string[]
    }
    const texts = briefTexts(brief)
    for (const e of ev) {
        if (typeof e !== "string") continue
        const isU = /^U\d+$/.test(e)
        const isC = /^C\d+$/.test(e)
        const text = isU || isC ? texts.get(e) : undefined
        if (text !== undefined) out.observed.push({ id: e, kind: isU ? "usage" : "conversations", text: cleanText(text) })
        else if (isU) out.usage.push(e)
        else if (isC) out.conversations.push(e)
        else if (/^https?:\/\//i.test(e) && parseHttp(e)) out.urls.push(parseHttp(e) as EvidenceUrl)
        else out.other.push(e)
    }
    return out
}

function parseHttp(s: string): EvidenceUrl | null {
    try {
        const u = new URL(s)
        if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.host) return null
        // Open the parsed href, not the raw string: what is opened must be the
        // URL whose host is shown, whatever the agent's text did to the parser.
        return { url: u.href, host: u.host, path: u.pathname + u.search + u.hash }
    } catch {
        return null
    }
}

/** True when the review stage finished: only then is a rank a ranking. */
export function rankShown(r: IdeasReport): boolean {
    return r.stages.some((x) => x?.stage === "review" && x.status === "ok")
}

/**
 * The ruling the card may claim. When the direction check didn't finish, main
 * still writes `stretches` into the finalist as a placeholder; that is not a
 * judgment, so it shows as no ruling.
 */
export function rulingShown(r: IdeasReport, f: Finalist): "fits" | "stretches" | "none" {
    if (!r.stages.some((x) => x?.stage === "direct" && x.status === "ok")) return "none"
    return f.ruling === "fits" ? "fits" : f.ruling === "stretches" ? "stretches" : "none"
}

/** The collapsed line of a decided card (spec §7.3, "Decided"). */
export function decisionLine(
    d: DecisionRec,
    shownReportId: string,
    acceptedInto: string | undefined
): { text: string; reason?: string; change: boolean; openTasks?: boolean } {
    if (d.decision === "accepted") {
        if (acceptedInto) {
            return {
                text: `Added to Tasks in ${acceptedInto}. Dispatching it sends only the title; the notes stay on the card.`,
                change: false,
                openTasks: true
            }
        }
        return { text: `Accepted ${fmtDay(d.at)}`, change: false }
    }
    const reason = d.decision === "dismissed" && d.reason ? d.reason : undefined
    if (d.reportId !== shownReportId) {
        // Idea ids are stable across runs, so a card can arrive already decided;
        // saying when is the honest reason it is collapsed.
        const text = d.decision === "dismissed" ? `You dismissed this on ${fmtDay(d.at)}` : `You saved this for later on ${fmtDay(d.at)}`
        return { text, reason, change: true }
    }
    return { text: d.decision === "dismissed" ? "Dismissed" : "Saved for later", reason, change: true }
}

// ---------------------------------------------------------------------------
// Stages

const STAGE_LABEL: Record<string, string> = {
    gather: "Reading local usage and crash data",
    "brief-usage": "Writing the anonymised usage brief",
    "brief-conversations": "Writing the anonymised conversations brief",
    // Since Task 11c the stage redacts and continues; its note carries the counts.
    leak: "Removing private names from the briefs",
    propose: "Proposing ideas (4 lenses, 2 at a time)",
    review: "Reviewing and ranking",
    direct: "Checking fit with DevDeck"
}
const PROGRESS_KEYS = ["gather", "brief-usage", "brief-conversations", "leak", "propose", "review", "direct"]
const LENS_LABEL: Record<Lens, string> = { friction: "friction", manual: "repeated work", market: "market", subtraction: "subtraction" }

const progressKey = (s: StageName): string => (s.startsWith("propose-") ? "propose" : s)

/**
 * The running list (spec §5). Status names only the current stage, so an
 * earlier row is "before", not "done": it may have failed or been skipped.
 */
export function stageRows(current: StageName | undefined): { label: string; state: "before" | "current" | "after" }[] {
    const at = current ? PROGRESS_KEYS.indexOf(progressKey(current)) : -1
    return PROGRESS_KEYS.map((k, i) => ({
        label: STAGE_LABEL[k],
        state: at < 0 ? "after" : i < at ? "before" : i === at ? "current" : "after"
    }))
}

const STATUS_WORD: Record<StageStatus, string> = {
    ok: "done",
    skipped: "skipped",
    cancelled: "cancelled",
    failed: "failed",
    timeout: "timed out"
}

/** Run details grid rows (spec §9): label · status · duration · tokens, plus the note. */
export function runDetailRows(r: IdeasReport): { key: string; label: string; status: string; loud: boolean; dur: string; tokens: string; note?: string }[] {
    return r.stages
        .filter((s) => s && typeof s.stage === "string")
        .map((s, i) => {
            const lens = s.stage.startsWith("propose-") ? (s.stage.slice(8) as Lens) : null
            return {
                key: `${s.stage}-${i}`,
                label: lens ? `Proposing: ${LENS_LABEL[lens] ?? lens}` : (STAGE_LABEL[s.stage] ?? s.stage),
                status: STATUS_WORD[s.status] ?? String(s.status),
                // Weight is the form for a failure; no danger hue, nothing was destroyed.
                loud: s.status === "failed" || s.status === "timeout",
                dur: s.status === "skipped" ? "—" : fmtDur(s.ms ?? 0),
                tokens: typeof s.tokens === "number" ? fmtTok(s.tokens) : "—",
                note: s.note || undefined
            }
        })
}
