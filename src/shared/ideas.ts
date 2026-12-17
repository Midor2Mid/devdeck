/**
 * Shared types for the Ideas report: settings, the stage pipeline's
 * intermediate shapes, the finished report, and the user's decisions.
 * Pure types plus the settings normaliser -- imported by main and renderer.
 */

/** Which `claude --model` alias runs the stages. */
export type IdeaModel = "sonnet" | "opus" | "haiku"

/**
 * The Ideas toggles. `auto` defaults OFF: a run spends up to 8 Claude sessions
 * on the user's plan, so nothing starts one unprompted until they ask. The other
 * two default on; `includeWeb` only gates the Market lens.
 *
 * `auto` replaced `enabled` (default true). The renderer saves the whole
 * `ideas` block on every settings write, so a stored `enabled: true` is the
 * old default and an explicit opt-in looking exactly alike - they cannot be
 * told apart. A new key resolves it: `enabled` is ignored, so everyone starts
 * off and anyone who wanted it re-ticks one box. An old `enabled: false` is
 * already off. Reading `enabled: true` as consent would be the silent-spend bug.
 */
export interface IdeasSettings {
    auto: boolean
    includeConversations: boolean
    includeWeb: boolean
    model: IdeaModel
}

/** Defaults for a settings.json that predates the feature. */
export const IDEAS_DEFAULTS: IdeasSettings = {
    auto: false,
    includeConversations: true,
    includeWeb: true,
    model: "sonnet"
}

const MODELS: readonly IdeaModel[] = ["sonnet", "opus", "haiku"]

/**
 * Coerce whatever settings.json held under `ideas` into a valid
 * IdeasSettings. Field by field, so a hand-edited bad value (model "gpt", a
 * string where a boolean belongs) falls back to its default rather than
 * poisoning the whole block or reaching `claude --model`.
 */
export function normalizeIdeasSettings(raw: unknown): IdeasSettings {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
    const flag = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d)
    return {
        auto: flag(r.auto, IDEAS_DEFAULTS.auto),
        includeConversations: flag(r.includeConversations, IDEAS_DEFAULTS.includeConversations),
        includeWeb: flag(r.includeWeb, IDEAS_DEFAULTS.includeWeb),
        model: MODELS.includes(r.model as IdeaModel) ? (r.model as IdeaModel) : IDEAS_DEFAULTS.model
    }
}

export type Lens = "friction" | "manual" | "market" | "subtraction"
export type StageName =
    | "gather"
    | "brief-usage"
    | "brief-conversations"
    | "leak"
    | `propose-${Lens}`
    | "review"
    | "direct"

/** One numbered fact from a brief ("U1" usage, "C1" conversations). */
export interface Observation {
    id: string
    text: string
}
export interface Brief {
    usage: Observation[]
    conversations: Observation[]
}

export type IdeaSize = "S" | "M" | "L"
export interface Idea {
    id: string
    lens: Lens
    title: string
    problem: string
    evidence: string[]
    proposal: string
    size: IdeaSize
    risk: string
}

export type Ruling = "fits" | "stretches" | "forbidden"
export interface Finalist extends Idea {
    rank: number
    why: string
    ruling: Ruling
    rulingNote: string
}
export interface Dropped {
    id: string
    title: string
    reason: string
}

/** A cancelled run throws and writes no report, so no stage is ever stored as cancelled. */
export type StageStatus = "ok" | "failed" | "timeout" | "skipped"
export interface StageResult {
    stage: StageName
    status: StageStatus
    ms: number
    tokens?: number
    note?: string
}

export interface IdeasReport {
    id: string
    startedAt: number
    finishedAt: number
    model: IdeaModel
    finalists: Finalist[]
    dropped: Dropped[]
    stages: StageResult[]
    incomplete: string[]
    tokens: number
    /**
     * The brief's observations AFTER the leak check (redacted, residual hits
     * dropped, ids kept), so the ids an idea cites as evidence can be read.
     * Absent on reports written before 2026-12-15 and on runs that ended
     * before the leak check.
     */
    brief?: Brief
}

/**
 * What a report amounts to, for the picker's option suffix and the screen's
 * body (they must not disagree). `empty` is the UI spec's "ran, found
 * nothing" (ideas-screen-ui.md §6 F / §9), distinct from "failed".
 */
export type ReportOutcome = "complete" | "partial" | "failed" | "empty"

/**
 * Classify a report. First match wins:
 * - failed: no finalists and a stage failed or timed out (a usage-brief failure
 *   ends the run with no finalists, so it lands here by the general rule)
 * - empty: no finalists and nothing failed (every candidate was dropped)
 * - partial: finalists, but the run recorded incomplete notes or a failed stage
 * - complete: otherwise
 * A "skipped" stage is a setting, not a failure, so it never counts. A report
 * from before 2026-12-15 whose leak stage failed (the old stop-on-match check)
 * has no finalists and a failed stage, so it reads as "failed". Stage
 * entries are read defensively: the store only checks that `stages` is an array,
 * and one hand-edited report must not break the whole list.
 */
export function reportOutcome(r: IdeasReport): ReportOutcome {
    const stageFailed = r.stages.some((x) => x?.status === "failed" || x?.status === "timeout")
    if (r.finalists.length === 0) return stageFailed ? "failed" : "empty"
    return r.incomplete.length > 0 || stageFailed ? "partial" : "complete"
}

/** The answer to `ideas.generate()`: started, or why not. */
export type GenerateResult =
    | { ok: true }
    | { ok: false; reason: "claude-missing" | "claude-unsupported" | "running" | "locked" }

/** One entry of `ideas.list()`. */
export interface IdeasListEntry {
    id: string
    finishedAt: number
    finalists: number
    outcome: ReportOutcome
}

export type Decision = "accepted" | "later" | "dismissed"
export interface DecisionRec {
    ideaId: string
    reportId: string
    title: string
    decision: Decision
    reason?: string
    at: number
}

export interface IdeasStatus {
    running: boolean
    stage?: StageName
    lastFinishedAt?: number
    /** `unsupported`: claude is on PATH (an npm install) but could not be started without a shell. */
    claude: "found" | "missing" | "unsupported" | "unknown"
    unreadReportId?: string
    latestReportId?: string
}
