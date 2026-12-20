import { readdirSync, statSync, openSync, readSync, closeSync } from "fs"
import { homedir } from "os"
import { join } from "path"
import { encodeProjectDir, SESSION_ID_RE } from "../shared/paths"
import type { TranscriptInfo, ExchangePreview } from "../preload/index"

/**
 * A read-only view of Claude Code's own transcripts, for deciding which
 * conversation a restored pane belongs to.
 *
 * Separate from `usage.ts`, which reads the same files for cost: that runs on a
 * panel the user opened and reads whole files; this runs on the launch path,
 * where a long conversation's transcript can be tens of megabytes and the pane
 * is waiting. Everything here reads the TAIL.
 */

/**
 * How much of the end of a transcript is read for a preview. Claude's `attachment`
 * records run 40-66KB each, so on real transcripts the user's own prompt can sit
 * ~145KB from the end; 256KB covers that. Runs for ~5 candidates plus claimed
 * rows at launch only.
 */
export const TAIL_BYTES = 262_144
/** How much of a prompt is shown in the card. */
export const PROMPT_MAX = 120
/**
 * When this main process started. A transcript modified after this was written
 * by something other than a restored DevDeck pane (spec A2). Captured at module
 * load, which is main startup — index.ts imports this module eagerly.
 */
export const STARTED_AT = Date.now()

function dirFor(cwd: string): string {
    return join(homedir(), ".claude", "projects", encodeProjectDir(cwd))
}

/**
 * The transcripts in a directory, newest first.
 *
 * The file's basename IS the CLI session id — that is what makes `--resume`
 * possible without parsing anything.
 */
export function listSessions(cwd: string, startedAt: number = STARTED_AT): TranscriptInfo[] | null {
    if (!cwd) return []
    const dir = dirFor(cwd)
    let names: string[]
    try {
        names = readdirSync(dir).filter((f) => f.endsWith(".jsonl"))
    } catch (err) {
        // ENOENT is a real answer: no transcripts for this directory yet, or no
        // ~/.claude at all. Anything else (EPERM from an AV, EBUSY) means we do
        // not know, and `null` keeps a caller from treating that as "gone".
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return []
        console.warn(`[transcripts] could not list ${dir}: ${(err as Error).message}`)
        return null
    }
    const out: TranscriptInfo[] = []
    for (const name of names) {
        try {
            const sessionId = name.slice(0, -".jsonl".length)
            // A name that reads as a flag is never a candidate (see SESSION_ID_RE).
            if (!SESSION_ID_RE.test(sessionId)) continue
            const st = statSync(join(dir, name))
            out.push({
                sessionId,
                mtimeMs: st.mtimeMs,
                writtenSinceLaunch: st.mtimeMs > startedAt
            })
        } catch {
            continue // vanished between readdir and stat
        }
    }
    return out.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/** Read the last TAIL_BYTES of a file as utf8. "" on any failure. */
export function readTail(file: string): string {
    let fd: number | null = null
    try {
        const size = statSync(file).size
        const start = Math.max(0, size - TAIL_BYTES)
        const len = size - start
        if (len <= 0) return ""
        const buf = Buffer.allocUnsafe(len)
        fd = openSync(file, "r")
        readSync(fd, buf, 0, len, start)
        let text = buf.toString("utf8")
        // A read that starts mid-file begins inside a record. Drop that fragment
        // (the first line) so it is never half-parsed. A read from byte 0 is whole.
        if (start > 0) {
            const nl = text.indexOf("\n")
            text = nl === -1 ? "" : text.slice(nl + 1)
        }
        return text
    } catch {
        return ""
    } finally {
        if (fd !== null) {
            try {
                closeSync(fd)
            } catch {
                /* ignore */
            }
        }
    }
}

/** The text a human actually typed in one row, or "" if the row is not that. */
function promptText(rec: Record<string, unknown>): string {
    if (rec.type !== "user" || rec.isMeta === true) return ""
    const msg = rec.message as { content?: unknown } | undefined
    const content = msg?.content
    if (typeof content === "string") return content
    if (!Array.isArray(content)) return ""
    // An array can hold tool_result parts, which are the machine talking back
    // through the user role. Only text parts are something a person typed.
    return content
        .filter((p): p is { type: string; text: string } => {
            const part = p as { type?: unknown; text?: unknown }
            return part?.type === "text" && typeof part.text === "string"
        })
        .map((p) => p.text)
        .join(" ")
}

/**
 * Turn the tail of a transcript into one preview.
 *
 * Exported for tests, and pure — every filesystem failure is already handled by
 * the time text arrives here, including "the file was unreadable", which
 * arrives as "".
 */
export function parseTail(sessionId: string, text: string): ExchangePreview {
    const empty: ExchangePreview = { sessionId, when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" }
    if (!text) return empty

    // Whole text in, every line counts. The partial first line of a tail read is
    // dropped by readTail, which is the only place that knows the cut was mid-file.
    const lines = text.split("\n")

    let when = 0
    let messageCount = 0
    let lastPrompt = ""
    // Claude appends `{"type":"last-prompt","lastPrompt":"..."}` near the end of a
    // transcript. It is the newest prompt without having to find a user row
    // behind the big attachment records, so it wins over a scanned user row.
    let recordedPrompt = ""
    // Undocumented records (spec A3). Last one wins: Claude re-appends the title
    // as the conversation grows, and a branch can change mid-conversation.
    let title = ""
    let branch = ""

    for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let rec: Record<string, unknown>
        try {
            rec = JSON.parse(trimmed) as Record<string, unknown>
        } catch {
            continue // a truncated or corrupt row is not a reason to have no preview
        }
        const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN
        if (!Number.isNaN(ts) && ts > when) when = ts
        if (rec.type === "ai-title" && typeof rec.aiTitle === "string" && rec.aiTitle.trim()) {
            title = rec.aiTitle
        }
        if (rec.type === "last-prompt" && typeof rec.lastPrompt === "string" && rec.lastPrompt.trim()) {
            recordedPrompt = rec.lastPrompt
        }
        if (typeof rec.gitBranch === "string" && rec.gitBranch) branch = rec.gitBranch
        const prompt = promptText(rec)
        if (prompt) {
            messageCount += 1
            lastPrompt = prompt
        }
    }

    const clip = (s: string): string => {
        const flat = s.replace(/\s+/g, " ").trim()
        return flat.length > PROMPT_MAX ? flat.slice(0, PROMPT_MAX) + "…" : flat
    }
    return { sessionId, when, messageCount, lastPrompt: clip(recordedPrompt || lastPrompt), title: clip(title), branch }
}

/**
 * A one-exchange preview of one conversation.
 *
 * `null` means "exists but cannot be previewed": the id is not a bare basename,
 * the file is missing or unreadable, or the tail window holds no complete line
 * (one record bigger than TAIL_BYTES). It does NOT mean "no conversation". A
 * caller must not treat null as proof that the transcript is absent.
 */
export function lastExchange(cwd: string, sessionId: string): ExchangePreview | null {
    if (!cwd || !sessionId) return null
    // Basename-only: the id comes from a renderer message and is about to be
    // joined onto a path. A traversal here would read an arbitrary file.
    if (!SESSION_ID_RE.test(sessionId)) return null
    const text = readTail(join(dirFor(cwd), sessionId + ".jsonl"))
    if (!text) return null
    return parseTail(sessionId, text)
}
