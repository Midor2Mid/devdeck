/**
 * Stage 1 of the Ideas report: gather. Turns local facts (usage counts, the
 * crash log, the user's recent Claude Code prompts) into plain text the later
 * stages brief from. Nothing here talks to a network or a model.
 *
 * Everything gathered is untrusted input to the agent stages, and the
 * conversation text is the user's private writing: the caller runs the leak
 * check over what the briefs produce, using the `folders` returned here.
 */

import { open, readdir, stat } from "fs/promises"
import { join } from "path"
import { readJson } from "./readJson"
import { settingsPath } from "./settings"
import { readEntries } from "./crashSink"
import { oldestUsageAt, type readUsage } from "./usageLog"
import { MODAL_IDS, VIEW_IDS } from "../shared/usageEvents"
import { normalizeIdeasSettings, type IdeasSettings } from "../shared/ideas"

const DAY_MS = 86_400_000
/** Transcript window, per the spec: files older than this are never opened. */
const PROMPT_WINDOW_DAYS = 7
/** One pasted log must not eat the whole cap and starve every other prompt. */
const PER_PROMPT_CHARS = 600
/**
 * Only the tail of a transcript is read. They reach hundreds of MB and the
 * newest prompts are at the end; reading the lot to keep 60 kB is the wrong trade.
 */
const TAIL_BYTES = 4 * 1024 * 1024
const MAX_CRASHES_LISTED = 5

/**
 * The Ideas block of settings.json, normalized. A missing or unreadable file
 * reads as the defaults: this is a read-only consumer, so unlike a loader that
 * writes back it has no reason to distinguish the two beyond not crashing.
 */
export function readIdeasSettings(): IdeasSettings {
    const loaded = readJson<{ ideas?: unknown }>(settingsPath())
    return normalizeIdeasSettings(loaded.ok ? loaded.data?.ideas : undefined)
}

function dayKey(t: number): string {
    return new Date(t).toISOString().slice(0, 10)
}

/** The longest window the summary reports on. */
const SUMMARY_MAX_DAYS = 30

/**
 * Per-event counts for the last 7 days and the summary window, plus the views
 * and modals never opened in that window. The window is the log's real age
 * (from its oldest record, rounded up to whole days) capped at 30: a log that
 * began 3 minutes ago must not be read as "never opened in 30 days", which is
 * exactly what the subtraction lens acts on. Raw lines cover the recent days
 * and the daily roll-up covers the older ones; both are added so the window
 * spans the boundary. Each line counts once (its `n` is a duration for
 * `op.slow`, not a repeat count). Roll-ups are day-granular, so the 30-day
 * edge is by whole day.
 */
export function summarizeUsage(u: ReturnType<typeof readUsage>, now: number): string {
    const c7 = new Map<string, number>()
    const c30 = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string, by: number): void => {
        m.set(k, (m.get(k) ?? 0) + by)
    }
    for (const l of u.lines) {
        if (l.t >= now - 30 * DAY_MS) bump(c30, l.e, 1)
        if (l.t >= now - 7 * DAY_MS) bump(c7, l.e, 1)
    }
    const oldest = dayKey(now - 30 * DAY_MS)
    for (const [day, counts] of Object.entries(u.daily)) {
        if (day < oldest) continue
        for (const [e, n] of Object.entries(counts)) {
            bump(c30, e, n)
            if (day >= dayKey(now - 7 * DAY_MS)) bump(c7, e, n)
        }
    }
    const first = oldestUsageAt(u)
    if (first === undefined) return "Usage counts: (no usage recorded)"
    const days = Math.min(SUMMARY_MAX_DAYS, Math.max(1, Math.ceil((now - first) / DAY_MS)))
    const span = days === 1 ? "the last day" : `the last ${days} days`
    const out: string[] = [`Usage counts (last 7 days / ${span}; usage recording began ${dayKey(first)}):`]
    const names = [...c30.keys()].sort()
    if (names.length === 0) out.push("(no usage recorded)")
    for (const e of names) out.push(`${e}: 7d=${c7.get(e) ?? 0}, ${days}d=${c30.get(e) ?? 0}`)
    const unopened = [
        ...VIEW_IDS.filter((id) => !c30.get(`view.open:${id}`)).map((id) => `view ${id}`),
        ...MODAL_IDS.filter((id) => !c30.get(`modal.open:${id}`)).map((id) => `modal ${id}`)
    ]
    out.push(`Never opened in ${span}: ${unopened.length ? unopened.join(", ") : "(none)"}`)
    return out.join("\n")
}

/**
 * A short summary of the caught-error log, read through crashSink's own
 * reader (which already redacts and caps) rather than re-parsing the file.
 */
export function summarizeCrashes(): string {
    const r = readEntries()
    if (!r.ok) return "Crash log: unreadable, so error history is unknown."
    if (r.entries.length === 0) return "Crash log: no errors recorded."
    const top = [...r.entries].sort((a, b) => b.count - a.count).slice(0, MAX_CRASHES_LISTED)
    const lines = top.map(
        (e) => `- ${e.origin}/${e.source} x${e.count}: ${e.message.replace(/\s+/g, " ").slice(0, 160)}`
    )
    return [`Crash log: ${r.entries.length} distinct error(s). Most frequent:`, ...lines].join("\n")
}

/** Harness-injected "user" rows that the person did not type. */
const HARNESS_PREFIXES = ["<command-", "<local-command", "<system-reminder>"]

/** The typed text of a user row, or null when it is not the person's own prompt. */
function typedText(row: Record<string, unknown>): string | null {
    if (row.type !== "user" || row.isMeta === true || row.isSidechain === true) return null
    const content = (row.message as { content?: unknown } | undefined)?.content
    let text: string
    if (typeof content === "string") {
        text = content
    } else if (Array.isArray(content)) {
        if (content.some((p) => p && typeof p === "object" && (p as { type?: unknown }).type === "tool_result")) return null
        text = content
            .filter((p): p is { type: "text"; text: string } => !!p && p.type === "text" && typeof p.text === "string")
            .map((p) => p.text)
            .join("\n")
    } else return null
    text = text.trim()
    if (!text || HARNESS_PREFIXES.some((p) => text.startsWith(p))) return null
    return text
}

/**
 * Leak-check terms for every project folder name. encodeProjectDir turns each
 * non-alphanumeric into "-" and lowercases, so separators are unrecoverable;
 * instead: split on "-", drop the path prefix the folders share (leading
 * tokens that are the modal token in at least half of all folders; with one
 * folder, only a single-letter drive token), then return each remaining token
 * and the 2- and 3-token suffix phrases joined by "-" and " ". The raw name is
 * deliberately not returned. Generic words are not filtered here; the leak
 * check does that by length and stoplist.
 */
function folderTerms(names: string[]): string[] {
    const split = names.map((n) => n.split("-").filter(Boolean).map((t) => t.toLowerCase()))
    const shared: string[] = []
    if (split.length >= 2) {
        for (let i = 0; ; i++) {
            const tally = new Map<string, number>()
            for (const t of split) if (i < t.length) tally.set(t[i], (tally.get(t[i]) ?? 0) + 1)
            let best = ""
            let bestN = 0
            for (const [tok, n] of tally) if (n > bestN) [best, bestN] = [tok, n]
            // At least 2 folders AND half of them: with exactly 2 folders a token
            // in only one would otherwise tie its way into the prefix.
            if (bestN < 2 || bestN * 2 < split.length) break
            shared.push(best)
        }
    }
    const out = new Set<string>()
    for (const tokens of split) {
        let k = 0
        if (split.length >= 2) {
            // Never consume the final token: a folder equal to the prefix keeps its name.
            while (k < shared.length && k < tokens.length - 1 && tokens[k] === shared[k]) k++
        } else if (tokens[0]?.length === 1) k = 1
        const rest = tokens.slice(k)
        for (const t of rest) out.add(t)
        for (const n of [2, 3]) {
            if (rest.length < n) continue
            const tail = rest.slice(-n)
            out.add(tail.join("-"))
            out.add(tail.join(" "))
        }
    }
    return [...out]
}

/**
 * Leak-check terms for every folder under `projectsRoot`, from the folder names
 * alone: no transcript file is opened. Used when conversations are turned off,
 * where the leak check still needs the client names but the prompts must not
 * be read. A missing root gives no terms, as in extractPrompts.
 */
export async function listFolderTerms(projectsRoot: string, scratchRoot?: string): Promise<string[]> {
    try {
        return folderTerms(withoutScratch(await readdir(projectsRoot), scratchRoot))
    } catch {
        return []
    }
}

/**
 * Drop the folders Claude Code would create for DevDeck's own Ideas runs: the
 * scratch root (`userData/ideas/work`) encoded the way Claude Code names project
 * folders. Runs use --no-session-persistence, so there should be none; if a
 * build ever ignores that, those transcripts hold our own prompts (raw
 * conversation text, web-shaped market text) and must not feed the next brief.
 */
function withoutScratch(dirs: string[], scratchRoot?: string): string[] {
    if (!scratchRoot) return dirs
    const enc = scratchRoot.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase()
    return dirs.filter((d) => !d.toLowerCase().startsWith(enc))
}

async function readTail(path: string, size: number): Promise<string> {
    const fh = await open(path, "r")
    try {
        const len = Math.min(size, TAIL_BYTES)
        const buf = Buffer.alloc(len)
        await fh.read(buf, 0, len, size - len)
        const s = buf.toString("utf8")
        // A tail read starts mid-line: drop the partial first line.
        return len < size ? s.slice(s.indexOf("\n") + 1) : s
    } finally {
        await fh.close()
    }
}

/**
 * The user's typed prompts from Claude Code transcripts modified in the last
 * 7 days, newest first, stopping at `capBytes`. `folders` holds leak-check terms
 * decoded from EVERY folder under the root, regardless of age. Folders of
 * DevDeck's own Ideas runs (under `scratchRoot`) are skipped for both.
 */
export async function extractPrompts(
    projectsRoot: string,
    now: number,
    capBytes = 60_000,
    scratchRoot?: string
): Promise<{ text: string; folders: string[] }> {
    const cutoff = now - PROMPT_WINDOW_DAYS * DAY_MS
    const files: { path: string; mtime: number; size: number }[] = []
    let dirs: string[]
    try {
        dirs = withoutScratch(await readdir(projectsRoot), scratchRoot)
    } catch {
        return { text: "", folders: [] }
    }
    // Every folder counts for the leak check, however old: a client whose
    // transcripts are 8 days stale is still a client name. Only prompts are windowed.
    const folders = folderTerms(dirs)
    for (const dir of dirs) {
        let names: string[]
        try {
            names = await readdir(join(projectsRoot, dir))
        } catch {
            continue
        }
        for (const name of names) {
            if (!name.endsWith(".jsonl")) continue
            const path = join(projectsRoot, dir, name)
            try {
                const st = await stat(path)
                if (!st.isFile() || st.mtimeMs < cutoff) continue
                files.push({ path, mtime: st.mtimeMs, size: st.size })
            } catch {
                continue
            }
        }
    }
    files.sort((a, b) => b.mtime - a.mtime)

    const parts: string[] = []
    let bytes = 0
    outer: for (const f of files) {
        let rows: string[]
        try {
            rows = (await readTail(f.path, f.size)).split("\n")
        } catch {
            continue
        }
        for (let i = rows.length - 1; i >= 0; i--) {
            if (!rows[i].trim()) continue
            let row: Record<string, unknown>
            try {
                row = JSON.parse(rows[i])
            } catch {
                continue
            }
            const when = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN
            if (Number.isFinite(when) && when < cutoff) continue
            const text = typedText(row)
            if (!text) continue
            const line = "- " + text.replace(/\s+/g, " ").slice(0, PER_PROMPT_CHARS) + "\n"
            const size = Buffer.byteLength(line)
            if (bytes + size > capBytes) break outer
            parts.push(line)
            bytes += size
        }
    }
    return { text: parts.join(""), folders }
}
