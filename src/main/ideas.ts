/**
 * The Ideas run's lifecycle (one at a time, cancellable, a daily automatic
 * start), the real gather, and the validated entry points the ideas:* IPC
 * calls. The pipeline itself (and its privacy boundaries) is in ideasRun.ts;
 * its public names are re-exported here so callers import from one place.
 */

import { BrowserWindow } from "electron"
import { spawn } from "child_process"
import { homedir } from "os"
import { join } from "path"
import { mkdirSync } from "fs"
import { rm } from "fs/promises"
import * as agent from "./ideasAgent"
import { hasNodeOptions, type ClaudeLookup } from "./ideasAgent"
import { buildTerms } from "./ideasLeak"
import { extractPrompts, listFolderTerms, readIdeasSettings, summarizeCrashes, summarizeUsage } from "./ideasGather"
import { listProjects } from "./projects"
import { usageBeganAt, readUsage, track } from "./usageLog"
import * as store from "./ideasStore"
import type {
    Decision,
    DecisionRec,
    GenerateResult,
    IdeasSettings,
    IdeasStatus,
    StageName
} from "../shared/ideas"

export { listReports, getReport, isIdeasId } from "./ideasStore"
export { runIdeas, IdeasCancelled, MAX_DISMISSED_IN_PROMPT } from "./ideasRun"
import { runIdeas, IdeasCancelled } from "./ideasRun"
import type { IdeasDeps } from "./ideasRun"
export type { IdeasDeps } from "./ideasRun"

const MIN = 60_000
/** Per-stage agent timeouts, from the brief. */
function timeoutFor(stage: StageName): number {
    if (stage === "brief-usage" || stage === "brief-conversations") return 3 * MIN
    if (stage === "propose-market") return 10 * MIN
    if (stage.startsWith("propose-")) return 6 * MIN
    if (stage === "review") return 4 * MIN
    return 3 * MIN
}
const AUTO_AFTER_MS = 20 * 60 * MIN
const AUTO_DELAY_MS = 3 * MIN
/**
 * The automatic run waits until the usage log covers this much time (or the
 * user has pressed Generate once): a report built from the first minutes of
 * logging would read almost every view as unused.
 */
const AUTO_MIN_LOG_AGE_MS = 3 * 24 * 60 * MIN

// ---------------------------------------------------------------------------
// The real gather

/** `git config --global <key>`, or undefined. shell:false: the key is ours, but no shell is needed. */
function gitConfig(key: string): Promise<string | undefined> {
    return new Promise((resolve) => {
        let out = ""
        let settled = false
        const done = (v: string | undefined): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(v)
        }
        const timer = setTimeout(() => done(undefined), 5000)
        try {
            const child = spawn("git", ["config", "--global", key], { shell: false, windowsHide: true })
            child.stdout?.on("data", (b: Buffer | string) => {
                if (out.length < 1000) out += b.toString()
            })
            child.on("error", () => done(undefined))
            child.on("close", (code: number | null) => done(code === 0 && out.trim() ? out.trim() : undefined))
        } catch {
            done(undefined)
        }
    })
}

/**
 * Stage 1. Builds the leak-check terms from projects.json, every folder under
 * ~/.claude/projects and the user's git name/email. If projects.json exists
 * but cannot be read, this throws: a leak check missing the project names is
 * not one to run a privacy-sensitive pipeline behind.
 */
async function realGather(
    now: number,
    settings: IdeasSettings
): Promise<{ usage: string; crashes: string; prompts: string; terms: string[]; note?: string }> {
    const projStore = listProjects()
    if (projStore.unreadable) throw new Error("projects.json unreadable")
    const root = join(homedir(), ".claude", "projects")
    // Conversations off means the transcripts are not opened at all: the leak
    // check still needs the folder names, and those come from a directory listing.
    const scratch = store.workRoot()
    const ex = settings.includeConversations
        ? await extractPrompts(root, now, undefined, scratch)
        : { text: "", folders: await listFolderTerms(root, scratch) }
    const [userName, email] = await Promise.all([gitConfig("user.name"), gitConfig("user.email")])
    const terms = buildTerms({
        projects: projStore.projects.map((p) => ({ name: p.name, path: p.path })),
        folders: ex.folders,
        userName,
        email
    })
    return {
        usage: summarizeUsage(readUsage(now), now),
        crashes: summarizeCrashes(),
        prompts: ex.text,
        terms,
        // Said, not hidden: the check is weaker without the user's own name.
        note: userName && email ? undefined : "git name/email unavailable; leak check used project and folder names only"
    }
}

// ---------------------------------------------------------------------------
// Lifecycle

let current: { ac: AbortController; stage?: StageName } | null = null
/** resolveClaude(), cached for the app session. undefined = not resolved yet. */
let claude: ClaudeLookup | undefined
let claudeResolving: Promise<ClaudeLookup> | null = null
let autoTimer: ReturnType<typeof setTimeout> | null = null

/** Never rejects: a lookup that throws is a claude we cannot find. */
function resolveClaudeCached(): Promise<ClaudeLookup> {
    if (claude !== undefined) return Promise.resolve(claude)
    if (!claudeResolving) {
        // Through a .then so a synchronous throw is caught like a rejection.
        claudeResolving = Promise.resolve()
            .then(() => agent.resolveClaude())
            .catch((): ClaudeLookup => ({ state: "missing" }))
            .then((found) => {
                claude = found
                claudeResolving = null
                broadcast()
                return found
            })
    }
    return claudeResolving
}

/** The refusal for a claude known to be unusable, or null. */
function claudeRefusal(): GenerateResult | null {
    if (claude?.state === "missing") return { ok: false, reason: "claude-missing" }
    if (claude?.state === "unsupported") return { ok: false, reason: "claude-unsupported" }
    return null
}

function broadcast(): void {
    const status = getStatus()
    for (const w of BrowserWindow.getAllWindows()) {
        try {
            if (!w.isDestroyed()) w.webContents.send("ideas:changed", status)
        } catch {
            /* window going away */
        }
    }
}

/** Running state, current stage, claude presence and which report is new. */
export function getStatus(): IdeasStatus {
    if (claude === undefined) void resolveClaudeCached()
    const latest = store.listReports()[0]
    const read = store.readIds()
    return {
        running: current !== null,
        stage: current?.stage,
        lastFinishedAt: store.lastFinishedAt(),
        claude: claude === undefined ? "unknown" : claude.state,
        latestReportId: latest?.id,
        unreadReportId: latest && !read.includes(latest.id) ? latest.id : undefined
    }
}

/**
 * Start a run in the background. Says why not when it can't: `running` (this
 * process has one), `claude-missing` / `claude-unsupported` (known missing, or
 * an npm install that could not be resolved; an unknown claude is let through
 * and resolved inside the run, which is the auto path), or `locked`
 * (another process holds run.lock). `ideas:generate` works whether or not the
 * feature is enabled; `enabled` only gates the automatic run.
 */
export function startRun(trigger: "auto" | "manual"): GenerateResult {
    // The automatic run is below normal priority (spec 5.2); one the user asked
    // for is not, since they are waiting on it.
    const lowPriority = trigger === "auto"
    if (current !== null) return { ok: false, reason: "running" }
    const refused = claudeRefusal()
    if (refused) return refused
    if (!store.acquireLock()) return { ok: false, reason: "locked" }
    const ac = new AbortController()
    const run: { ac: AbortController; stage?: StageName } = { ac }
    current = run
    if (trigger === "manual") {
        track("ideas.generate")
        store.recordManualGenerate()
    }
    const startedAt = Date.now()
    const workId = store.nextReportId(startedAt)
    const work = join(store.workRoot(), workId)

    void (async () => {
        try {
            // Debris from a run that died with the process. Safe: we hold the lock.
            await rm(store.workRoot(), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
            const found = await resolveClaudeCached()
            if (found.state !== "found" || ac.signal.aborted) return
            const exe = found.launch
            mkdirSync(work, { recursive: true })
            const settings = readIdeasSettings()
            const dec = store.loadDecisions()
            const deps: IdeasDeps = {
                now: Date.now,
                settings,
                nodeOptionsDropped: hasNodeOptions(process.env),
                decisions: dec.ok ? dec.recs : [],
                gather: () => realGather(Date.now(), settings),
                runAgent: (c, stage) =>
                    agent.runAgent(exe, {
                        ...c,
                        model: settings.model,
                        cwd: work,
                        timeoutMs: timeoutFor(stage),
                        signal: ac.signal,
                        lowPriority
                    }),
                onStage: (s) => {
                    run.stage = s
                    broadcast()
                }
            }
            const report = await runIdeas(deps, ac.signal)
            if (ac.signal.aborted) return
            report.id = store.nextReportId(report.finishedAt)
            store.writeReport(report)
            store.recordFinished(report.finishedAt)
        } catch (err) {
            if (!(err instanceof IdeasCancelled)) {
                // Name only: a message could carry text from the run.
                console.error("[ideas] run failed:", (err as Error)?.name ?? "error")
            }
        } finally {
            // Children were killed by runAgent's abort path; Windows may hold the
            // cwd for a moment after taskkill, hence the retries.
            await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {})
            store.releaseLock()
            if (current === run) current = null
            broadcast()
        }
    })()
    broadcast()
    return { ok: true }
}

/**
 * `ideas:generate`: the user's click. If claude has not been looked up yet,
 * look it up first so the answer is `claude-missing` / `claude-unsupported`
 * rather than a run that silently does nothing. A second click while the lookup is in flight shares
 * the lookup and the `current` check in startRun then answers `running`.
 */
export async function generate(): Promise<GenerateResult> {
    if (current !== null) return { ok: false, reason: "running" }
    // resolveClaudeCached never rejects: a throwing lookup reads as missing.
    if (claude === undefined) await resolveClaudeCached()
    return startRun("manual")
}

/** `ideas:decisions`: readable=false when decisions.json exists but cannot be read. */
export function decisions(): { readable: boolean; records: DecisionRec[] } {
    const d = store.loadDecisions()
    return d.ok ? { readable: true, records: d.recs } : { readable: false, records: [] }
}

/**
 * Cancel the run in flight, if any. Its claude processes are killed by
 * runAgent's abort path (an async `taskkill`). `sync` is for app teardown: the
 * trees are reaped synchronously first, because the process exits before an
 * async kill would finish.
 */
export function cancelRun(opts: { sync?: boolean } = {}): void {
    if (opts.sync) agent.killAllSync()
    current?.ac.abort()
}

/** True when the usage log is at least AUTO_MIN_LOG_AGE_MS old, or the user has pressed Generate once. */
function autoReleased(now: number): boolean {
    if (store.hasManualGenerated()) return true
    const first = usageBeganAt(readUsage(now))
    return first !== undefined && now - first >= AUTO_MIN_LOG_AGE_MS
}

/**
 * Arm the automatic run: when the feature is on, the last run finished more
 * than 20 hours ago, and the usage log is at least 3 days old (or the user has
 * pressed Generate once), start one 3 minutes from now. Re-checked when the
 * timer fires, since the user may have turned it off or run one by hand.
 */
export function scheduleAuto(): void {
    const due = (): boolean => {
        if (!readIdeasSettings().enabled) return false
        if (!autoReleased(Date.now())) return false
        const last = store.lastFinishedAt()
        return last === undefined || Date.now() - last > AUTO_AFTER_MS
    }
    if (autoTimer || !due()) return
    autoTimer = setTimeout(() => {
        autoTimer = null
        if (due()) startRun("auto")
    }, AUTO_DELAY_MS)
    autoTimer.unref?.()
}

// ---------------------------------------------------------------------------
// Decisions and IPC validation

const DECISIONS: readonly Decision[] = ["accepted", "later", "dismissed"]
const REASON_MAX = 500
const TITLE_MAX = 200

/**
 * Record a decision on an idea in a report. The idea must exist in that
 * report, and the stored title is the report's, not the caller's: decision
 * titles are fed back into agent prompts, so they must be text the pipeline
 * produced. Throws when the idea is unknown or decisions.json is unreadable.
 */
export function decide(rec: Omit<DecisionRec, "at">): void {
    const report = store.getReport(rec.reportId)
    const idea = report?.finalists.find((f) => f.id === rec.ideaId) ?? report?.dropped.find((d) => d.id === rec.ideaId)
    if (!idea) throw new Error("no such idea in that report")
    const out: DecisionRec = { ideaId: rec.ideaId, reportId: rec.reportId, title: idea.title, decision: rec.decision, at: Date.now() }
    if (rec.reason) out.reason = rec.reason
    store.saveDecision(out)
    broadcast()
}

/**
 * Shape-check an `ideas:decide` payload. This is an input-shape check, not a
 * security boundary: the renderer already has the app. Anything not exactly
 * the expected shape is refused.
 */
export function parseDecidePayload(p: unknown): Omit<DecisionRec, "at"> | null {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null
    const r = p as Record<string, unknown>
    if (!store.isIdeaId(r.ideaId) || !store.isReportId(r.reportId)) return null
    if (typeof r.title !== "string" || r.title.length > TITLE_MAX) return null
    if (!DECISIONS.includes(r.decision as Decision)) return null
    if (r.reason !== undefined && (typeof r.reason !== "string" || r.reason.length > REASON_MAX)) return null
    return {
        ideaId: r.ideaId,
        reportId: r.reportId,
        title: r.title,
        decision: r.decision as Decision,
        ...(r.reason ? { reason: r.reason as string } : {})
    }
}

/** `ideas:decide`: false for a malformed payload, an unknown idea, or a failed write. */
export function decideIpc(p: unknown): boolean {
    const rec = parseDecidePayload(p)
    if (!rec) return false
    try {
        decide(rec)
        return true
    } catch {
        return false
    }
}

/** `ideas:markRead`: false for a malformed id or an unknown report. */
export function markReadIpc(id: unknown): boolean {
    if (!store.isReportId(id)) return false
    const ok = store.markRead(id)
    if (ok) broadcast()
    return ok
}

/** Test-only: forget the cached claude lookup and any run state. */
export function resetIdeasForTest(): void {
    claude = undefined
    claudeResolving = null
    current = null
    if (autoTimer) clearTimeout(autoTimer)
    autoTimer = null
}
