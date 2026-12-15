/**
 * Shared types for the Ideas report: settings, the stage pipeline's
 * intermediate shapes, the finished report, and the user's decisions.
 * Pure types plus the settings normaliser -- imported by main and renderer.
 */

/** Which `claude --model` alias runs the stages. */
export type IdeaModel = "sonnet" | "opus" | "haiku"

/** The Ideas toggles. All three default on; `includeWeb` only gates the Market lens. */
export interface IdeasSettings {
    enabled: boolean
    includeConversations: boolean
    includeWeb: boolean
    model: IdeaModel
}

/** Defaults for a settings.json that predates the feature. */
export const IDEAS_DEFAULTS: IdeasSettings = {
    enabled: true,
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
        enabled: flag(r.enabled, IDEAS_DEFAULTS.enabled),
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

export type StageStatus = "ok" | "failed" | "timeout" | "skipped" | "cancelled"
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
    claude: "found" | "missing" | "unknown"
    unreadReportId?: string
    latestReportId?: string
}
