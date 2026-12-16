/**
 * Schema-checked parsing of the Ideas agents' JSON answers. A model's output
 * is untrusted text: nothing here trusts a field's type, length or id until it
 * has been checked, and every id that comes back is looked up against ids the
 * pipeline itself issued (observation ids, pool ids, finalist ids).
 */
import { createHash } from "node:crypto"
import type { Dropped, Finalist, Idea, IdeaSize, Lens, Observation, Ruling } from "../shared/ideas"
import { cleanLine, cleanText, cleanTitle } from "../shared/safeText"

const TITLE_MAX = 120
export const FIELD_MAX = 1200
const OBSERVATION_MAX = 300
const OBSERVATIONS_PER_SECTION = 25
const IDEAS_PER_LENS = 8
const FINALISTS_MAX = 5
const EVIDENCE_MAX_ITEMS = 10
const JSON_SCAN_MAX = 200_000
const JSON_START_ATTEMPTS = 20
const RAW_IDEAS_MAX = 50

/**
 * A free-text field (problem, proposal, risk): control and invisible format
 * characters removed, newlines kept. Model output can be steered by a web page
 * or a pasted log, and these fields end up in card notes.
 */
function clip(v: unknown, max: number): string {
    return typeof v === "string" ? cleanText(v).trim().slice(0, max).trim() : ""
}

/** A one-line field (an observation, a reviewer's why, a ruling note, an evidence item). */
function clipLine(v: unknown, max: number): string {
    return typeof v === "string" ? cleanLine(v).slice(0, max).trim() : ""
}

/**
 * An idea title. It becomes a Task-board card title, which dispatch types into
 * an agent CLI, so it is one line with no control bytes and cannot open with a
 * CLI sigil ("!" bash mode, "/" a command); see shared/safeText.ts.
 */
function clipTitle(v: unknown): string {
    return typeof v === "string" ? cleanTitle(v).slice(0, TITLE_MAX).trim() : ""
}

/**
 * True for an http(s) URL with a host, by the same test the renderer uses to
 * show a link: a bare "http://" must not pass the "must cite evidence" gate.
 */
function isHttpUrl(s: string): boolean {
    if (!/^https?:\/\//i.test(s)) return false
    try {
        const u = new URL(s)
        return (u.protocol === "http:" || u.protocol === "https:") && !!u.host
    } catch {
        return false
    }
}

/**
 * Replace every idea id (10 hex chars, issued by `ideaId`) that appears in an
 * agent's free text with that idea's quoted title. The prompts ask for titles;
 * this is the fallback, because a raw id on a card means nothing to the user.
 */
function idsToTitles(text: string, titles: Map<string, string>): string {
    if (titles.size === 0 || !text) return text
    return text.replace(/\b[0-9a-f]{10}\b/g, (m) => {
        const t = titles.get(m)
        return t === undefined ? m : `"${t}"`
    })
}

/**
 * A model's free-text field with ids swapped for titles, bounded by FIELD_MAX
 * AFTER the swap: a 10-char id becomes a quoted title of up to TITLE_MAX+2, so
 * clipping first and substituting second could push the result past the cap.
 * The pre-clip keeps the substitution's work bounded on hostile input.
 */
function titledLine(v: unknown, titles: Map<string, string>): string {
    return idsToTitles(clipLine(v, FIELD_MAX), titles).slice(0, FIELD_MAX).trim()
}

function isObj(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === "object" && !Array.isArray(v)
}

/**
 * Pull the first balanced `{...}` object out of model output. Tolerates code
 * fences and prose around it; braces inside JSON strings do not count toward
 * balance. If a balanced candidate does not parse, the next `{` is tried, so a
 * stray "{like this}" in the preamble cannot hide the real answer.
 */
export function extractJson(text: string): unknown | undefined {
    if (typeof text !== "string") return undefined
    // Untrusted output on the main thread: bound the work. Each failed start
    // rescans to the end, so unbounded input like "{{{{..." would be O(n^2).
    if (text.length > JSON_SCAN_MAX) text = text.slice(0, JSON_SCAN_MAX)
    let from = 0
    for (let attempt = 0; attempt < JSON_START_ATTEMPTS; attempt++) {
        const start = text.indexOf("{", from)
        if (start < 0) return undefined
        let depth = 0
        let inStr = false
        let esc = false
        for (let i = start; i < text.length; i++) {
            const ch = text[i]
            if (inStr) {
                if (esc) esc = false
                else if (ch === "\\") esc = true
                else if (ch === "\"") inStr = false
                continue
            }
            if (ch === "\"") inStr = true
            else if (ch === "{") depth++
            else if (ch === "}") {
                depth--
                if (depth === 0) {
                    try {
                        return JSON.parse(text.slice(start, i + 1))
                    } catch {
                        break
                    }
                }
            }
        }
        from = start + 1
    }
    return undefined
}

/**
 * Stable idea id: first 10 hex chars of sha1(lens + "|" + normalized title).
 * Normalised (lower-case, whitespace collapsed) so a re-run that rewords
 * nothing but spacing or case keeps the id a past decision was recorded under.
 */
export function ideaId(lens: Lens, title: string): string {
    const norm = title.toLowerCase().replace(/\s+/g, " ").trim()
    return createHash("sha1").update(`${lens}|${norm}`).digest("hex").slice(0, 10)
}

/**
 * Parse a brief agent's `{ "observations": ["..."] }` into numbered
 * observations (prefix + 1-based index). Empty or missing array is a valid
 * empty brief; unparseable output is null so the caller can tell the two apart.
 */
export function parseBrief(text: string, prefix: "U" | "C"): Observation[] | null {
    const j = extractJson(text)
    if (!isObj(j)) return null
    const arr = Array.isArray(j.observations) ? j.observations : []
    const out: Observation[] = []
    for (const o of arr) {
        const t = clipLine(o, OBSERVATION_MAX)
        if (!t) continue
        if (out.length >= OBSERVATIONS_PER_SECTION) break
        out.push({ id: `${prefix}${out.length + 1}`, text: t })
    }
    return out
}

function isSize(v: unknown): v is IdeaSize {
    return v === "S" || v === "M" || v === "L"
}

/**
 * Parse a proposer's ideas. An idea is kept only if it cites at least one
 * observation id that exists (`validIds`) or, for the market lens only, an
 * http(s) URL; the evidence list is reduced to those valid items. `id` and
 * `lens` are set here, never taken from the model.
 */
export function parseIdeas(text: string, lens: Lens, validIds: Set<string>): { ideas: Idea[]; dropped: Dropped[] } {
    const ideas: Idea[] = []
    const dropped: Dropped[] = []
    const j = extractJson(text)
    if (!isObj(j) || !Array.isArray(j.ideas)) return { ideas, dropped }
    const seen = new Set<string>()
    // Bound `dropped` too: only the first RAW_IDEAS_MAX entries are looked at.
    for (const raw of j.ideas.slice(0, RAW_IDEAS_MAX)) {
        if (!isObj(raw)) continue
        const title = clipTitle(raw.title)
        if (!title) continue
        const id = ideaId(lens, title)
        const drop = (reason: string): void => {
            dropped.push({ id, title, reason })
        }
        if (ideas.length >= IDEAS_PER_LENS) {
            drop("over limit")
            continue
        }
        if (seen.has(id)) {
            drop("duplicate")
            continue
        }
        if (!isSize(raw.size)) {
            drop("bad size")
            continue
        }
        const evidence = (Array.isArray(raw.evidence) ? raw.evidence : [])
            .filter((e): e is string => typeof e === "string")
            .map((e) => cleanLine(e))
            .filter((e) => validIds.has(e) || (lens === "market" && isHttpUrl(e)))
            .slice(0, EVIDENCE_MAX_ITEMS)
            .map((e) => e.slice(0, 500))
        if (evidence.length === 0) {
            drop("no evidence")
            continue
        }
        seen.add(id)
        ideas.push({
            id,
            lens,
            title,
            problem: clip(raw.problem, FIELD_MAX),
            evidence,
            proposal: clip(raw.proposal, FIELD_MAX),
            size: raw.size,
            risk: clip(raw.risk, FIELD_MAX)
        })
    }
    return { ideas, dropped }
}

/**
 * Parse the reviewer's picks against the pool. Unknown ids are ignored, at
 * most 5 finalists are kept and re-ranked 1..n in the order returned, and any
 * pool idea the reviewer neither picked nor dropped lands in `dropped` as
 * "not selected" so nothing vanishes silently. A pool id inside `why` or a
 * dropped reason becomes that idea's quoted title. Null when nothing parses.
 */
export function parseReview(
    text: string,
    pool: Idea[]
): { finalists: Omit<Finalist, "ruling" | "rulingNote">[]; dropped: Dropped[] } | null {
    const j = extractJson(text)
    if (!isObj(j) || !Array.isArray(j.finalists)) return null
    const byId = new Map(pool.map((i) => [i.id, i]))
    const titles = new Map(pool.map((i) => [i.id, i.title]))
    const finalists: Omit<Finalist, "ruling" | "rulingNote">[] = []
    const picked = new Set<string>()
    for (const f of j.finalists) {
        if (finalists.length >= FINALISTS_MAX) break
        if (!isObj(f) || typeof f.id !== "string") continue
        const idea = byId.get(f.id)
        if (!idea || picked.has(idea.id)) continue
        picked.add(idea.id)
        finalists.push({ ...idea, rank: finalists.length + 1, why: titledLine(f.why, titles) })
    }
    const dropped: Dropped[] = []
    const gone = new Set<string>()
    if (Array.isArray(j.dropped)) {
        for (const d of j.dropped) {
            if (!isObj(d) || typeof d.id !== "string") continue
            const idea = byId.get(d.id)
            if (!idea || picked.has(idea.id) || gone.has(idea.id)) continue
            gone.add(idea.id)
            dropped.push({ id: idea.id, title: idea.title, reason: titledLine(d.reason, titles) || "dropped by reviewer" })
        }
    }
    for (const idea of pool) {
        if (picked.has(idea.id) || gone.has(idea.id)) continue
        gone.add(idea.id)
        dropped.push({ id: idea.id, title: idea.title, reason: "not selected" })
    }
    return { finalists, dropped }
}

function isRuling(v: unknown): v is Ruling {
    return v === "fits" || v === "stretches" || v === "forbidden"
}

/**
 * Attach the director's rulings to the finalists. A finalist with no valid
 * ruling becomes "stretches" / "no ruling returned" rather than being
 * dropped: whether to keep it is the orchestrator's call, not the parser's.
 * A finalist id inside a note becomes that idea's quoted title.
 * Null only when nothing parses.
 */
export function parseDirect(text: string, finalists: Finalist[]): Finalist[] | null {
    const j = extractJson(text)
    if (!isObj(j) || !Array.isArray(j.rulings)) return null
    const titles = new Map(finalists.map((f) => [f.id, f.title]))
    const rulings = new Map<string, { ruling: Ruling; note: string }>()
    for (const r of j.rulings) {
        if (!isObj(r) || typeof r.id !== "string" || !isRuling(r.ruling) || rulings.has(r.id)) continue
        rulings.set(r.id, { ruling: r.ruling, note: titledLine(r.note, titles) })
    }
    return finalists.map((f) => {
        const r = rulings.get(f.id)
        return r
            ? { ...f, ruling: r.ruling, rulingNote: r.note }
            : { ...f, ruling: "stretches" as const, rulingNote: "no ruling returned" }
    })
}
