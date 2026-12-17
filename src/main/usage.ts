import { readdirSync, readFileSync, statSync } from "fs"
import { homedir } from "os"
import { join } from "path"
import { listProjects } from "./projects"
import type { UsageSummary, UsageBucket } from "../preload/index"
import { encodeProjectDir } from "../shared/paths"
import { costOf as costOfTokens, priceFor } from "../shared/pricing"

export interface UsageRec {
    model: string
    input: number
    output: number
    cacheRead: number
    cacheCreate: number
    /** How many of `cacheCreate` went to the 1-hour cache; 0 when not split. */
    cacheCreate1h: number
    ts: string
}

/** One transcript row, as far as this parser cares about it. */
interface TranscriptRow {
    timestamp?: string
    requestId?: string
    /** Stable row id; survives the history copy a fork makes. */
    uuid?: string
    message?: {
        id?: string
        model?: string
        usage?: Record<string, number> & { cache_creation?: { ephemeral_1h_input_tokens?: number } }
    }
}

/**
 * The strongest stable identity a row carries, or null if it carries none.
 *
 * A fork rewrites `sessionId` but keeps the message and request ids, so those
 * are preferred over anything session-scoped. `uuid` is the last resort for
 * older rows written before `requestId` was present.
 */
function dedupeKey(row: TranscriptRow): string | null {
    const messageId = row.message?.id?.trim()
    const requestId = row.requestId?.trim()
    if (messageId && requestId) return `${messageId}:${requestId}`
    if (messageId) return `msg:${messageId}`
    const uuid = row.uuid?.trim()
    if (uuid) return `uuid:${uuid}`
    return null
}

/**
 * Extract token usage from a Claude Code transcript (.jsonl) — one rec per
 * assistant **message**, which is not the same as one per line.
 *
 * Claude Code writes a line per content block of a streamed assistant message,
 * and every one of those lines repeats the *same cumulative* `usage` object.
 * Counting lines therefore counted most messages twice: measured over a real
 * 7-day window on this machine, 18,248 usage-bearing lines carried only 9,215
 * distinct messages, inflating both the token total and the cost by 1.9x. That
 * figure reached `runs.jsonl` and the cost chips on task cards, so this was
 * never only a dashboard problem.
 *
 * Rows are folded on `dedupeKey`, and a fold takes the **max** of each token
 * class rather than the first value seen — a later row of the same message can
 * carry a more complete count than an earlier one, and the earlier one is not
 * wrong so much as unfinished.
 *
 * Folding is per file, because that is where the duplication happens. A global
 * fold would additionally risk merging two genuine sessions that share a
 * message id through a fork; measured here, per-file and global folds agree to
 * the token, so the wider one buys nothing and only costs safety.
 */
export function parseUsageLines(content: string): UsageRec[] {
    const out: UsageRec[] = []
    const indexByKey = new Map<string, number>()
    for (const line of content.split("\n")) {
        if (!line.trim()) continue
        let obj: TranscriptRow
        try {
            obj = JSON.parse(line)
        } catch {
            continue
        }
        const u = obj?.message?.usage
        if (!u || typeof u.output_tokens !== "number") continue
        const rec: UsageRec = {
            model: obj.message?.model ?? "unknown",
            input: u.input_tokens ?? 0,
            output: u.output_tokens ?? 0,
            cacheRead: u.cache_read_input_tokens ?? 0,
            cacheCreate: u.cache_creation_input_tokens ?? 0,
            // Priced at 2x input instead of 1.25x. Absent split = 5-minute.
            cacheCreate1h: Math.min(u.cache_creation?.ephemeral_1h_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0),
            ts: obj.timestamp ?? ""
        }
        const key = dedupeKey(obj)
        const seen = key === null ? undefined : indexByKey.get(key)
        if (seen === undefined) {
            out.push(rec)
            if (key !== null) indexByKey.set(key, out.length - 1)
            continue
        }
        const prev = out[seen]
        prev.input = Math.max(prev.input, rec.input)
        prev.output = Math.max(prev.output, rec.output)
        prev.cacheRead = Math.max(prev.cacheRead, rec.cacheRead)
        prev.cacheCreate = Math.max(prev.cacheCreate, rec.cacheCreate)
        prev.cacheCreate1h = Math.max(prev.cacheCreate1h, rec.cacheCreate1h)
    }
    return out
}

// The price table moved to shared/pricing.ts so the Board's per-card figure
// prices a token exactly as this dashboard does. Re-exported for callers here.
export { priceFor }

/**
 * Estimated USD cost of one usage record. An unpriced model (the retired
 * Claude 3 family, an unrecognisable id) adds nothing here: its tokens still
 * count, and no remembered price is passed off as a checked one.
 */
export function costOf(r: UsageRec): number {
    return costOfTokens(r) ?? 0
}

function mkBucket(label: string): UsageBucket {
    return { label, input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0, unpriced: 0 }
}
function addTo(b: UsageBucket, r: UsageRec): void {
    b.input += r.input
    b.output += r.output
    b.cacheRead += r.cacheRead
    b.cacheCreate += r.cacheCreate
    const tokens = r.input + r.output + r.cacheRead + r.cacheCreate
    b.tokens += tokens
    // An unpriced row's tokens are kept apart so the panel can say its dollar
    // figure leaves them out, instead of showing them as "$0.00" (free).
    const cost = costOfTokens(r)
    if (cost === null) b.unpriced = (b.unpriced ?? 0) + tokens
    else b.cost += cost
}
function getOr(map: Map<string, UsageBucket>, key: string): UsageBucket {
    let b = map.get(key)
    if (!b) {
        b = mkBucket(key)
        map.set(key, b)
    }
    return b
}

/** Aggregate tagged records into a summary (total + by model / project / day). */
export function summarize(tagged: { rec: UsageRec; project: string }[], sinceDays: number): UsageSummary {
    const total = mkBucket("total")
    const byModel = new Map<string, UsageBucket>()
    const byProject = new Map<string, UsageBucket>()
    const byDay = new Map<string, UsageBucket>()
    for (const { rec, project } of tagged) {
        addTo(total, rec)
        addTo(getOr(byModel, rec.model), rec)
        addTo(getOr(byProject, project), rec)
        addTo(getOr(byDay, rec.ts.slice(0, 10) || "?"), rec)
    }
    const byCost = (a: UsageBucket, b: UsageBucket): number => b.cost - a.cost
    return {
        sinceDays,
        total,
        byModel: [...byModel.values()].sort(byCost),
        byProject: [...byProject.values()].sort(byCost),
        byDay: [...byDay.values()].sort((a, b) => a.label.localeCompare(b.label))
    }
}

/**
 * What one project's agent work cost inside a time window.
 *
 * The dashboard slices spend by model / project / day, which answers "how much am
 * I spending" but never "what did *this* cost". Given a project path and the
 * window a unit of work occupied — a dispatched card, a pipeline run — this reads
 * that project's transcripts and totals only the records inside it.
 *
 * Necessarily an attribution, not a receipt: everything the agent did in this
 * project during the window counts, so a second session running alongside is
 * included. That's the honest reading of "what did this piece of work cost" on a
 * shared working tree, and the alternative (per-session transcript mapping) isn't
 * available — Claude Code names transcripts by project, not by pty.
 */
export function costInWindow(projectPath: string, fromMs: number, toMs: number): UsageBucket {
    const bucket = mkBucket("window")
    if (!projectPath || !Number.isFinite(fromMs)) return bucket
    const until = Number.isFinite(toMs) ? toMs : Date.now()
    if (until < fromMs) return bucket

    const dir = join(homedir(), ".claude", "projects", encodeProjectDir(projectPath))
    let files: string[]
    try {
        files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"))
    } catch {
        return bucket // no transcripts for this project yet
    }
    for (const file of files) {
        const fp = join(dir, file)
        try {
            // A transcript last written before the window opened cannot hold a
            // record inside it — skip the read entirely.
            if (statSync(fp).mtimeMs < fromMs) continue
            for (const rec of parseUsageLines(readFileSync(fp, "utf8"))) {
                if (!rec.ts) continue
                const t = Date.parse(rec.ts)
                if (Number.isNaN(t) || t < fromMs || t > until) continue
                addTo(bucket, rec)
            }
        } catch {
            continue
        }
    }
    return bucket
}

/** Read Claude Code's local transcripts and roll up token usage + estimated cost. */
export function tokenUsage(sinceDays = 7): UsageSummary {
    const root = join(homedir(), ".claude", "projects")
    const cutoff = Date.now() - sinceDays * 86_400_000
    const nameByFolder = new Map<string, string>()
    for (const pr of listProjects().projects) nameByFolder.set(encodeProjectDir(pr.path), pr.name)

    const tagged: { rec: UsageRec; project: string }[] = []
    let folders: string[]
    try {
        folders = readdirSync(root)
    } catch {
        return summarize([], sinceDays)
    }
    for (const folder of folders) {
        const dir = join(root, folder)
        let files: string[]
        try {
            if (!statSync(dir).isDirectory()) continue
            files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"))
        } catch {
            continue
        }
        // Claude Code transcripts cover the whole machine, so plenty of usage
        // belongs to folders that aren't DevDeck projects. "other" left users
        // staring at an unexplained bucket holding the entire headline figure.
        const project = nameByFolder.get(folder.toLowerCase()) ?? "outside DevDeck projects"
        for (const file of files) {
            const fp = join(dir, file)
            try {
                if (statSync(fp).mtimeMs < cutoff) continue
                for (const rec of parseUsageLines(readFileSync(fp, "utf8"))) {
                    if (rec.ts && Date.parse(rec.ts) < cutoff) continue
                    tagged.push({ rec, project })
                }
            } catch {
                continue
            }
        }
    }
    return summarize(tagged, sinceDays)
}
