/**
 * Which model a Claude Code session ACTUALLY ran, read from its own transcript.
 *
 * The preset's model is a request - an env var handed to the CLI, which a
 * `/model` inside the session, a settings file or an account limit can all
 * override. The transcript's `message.model` on an assistant row is what the
 * API answered with, so it is the only thing DevDeck shows as fact.
 *
 * No electron, no node builtins: shared, and unit-tested under node.
 */

/**
 * What a model id may look like before it is shown. Claude ids, aliases with a
 * context suffix (`sonnet[1m]`), Bedrock/Vertex ids with `:`, `@`, `/` - and
 * nothing else, so a corrupt or hostile transcript cannot put arbitrary text
 * on a tooltip.
 */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/\-[\]]{0,99}$/

/**
 * The model of the newest assistant row written at or after `sinceMs`, or null.
 *
 * `sinceMs` is when this pane's current process started: a pane's recorded
 * conversation outlives its process (that is what makes resume work), so
 * without the floor a fresh process that has not answered yet would inherit
 * the previous run's model and state it as this one's.
 *
 * Skipped: rows without a parseable timestamp (cannot be placed after the
 * floor), Claude Code's `<synthetic>` rows (written locally for an error or an
 * interrupt - no model answered them), and ids that fail MODEL_ID_RE.
 *
 * Scans from the end, so a `/model` switch mid-session reports the newer one.
 */
export function lastModelSince(text: string, sinceMs: number): string | null {
    if (!text) return null
    const lines = text.split("\n")
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim()
        // Cheap reject before JSON.parse: most rows in a long tail are not it.
        if (!line || !line.includes('"model"')) continue
        let row: Record<string, unknown>
        try {
            row = JSON.parse(line) as Record<string, unknown>
        } catch {
            continue
        }
        if (!row || typeof row !== "object" || row.type !== "assistant") continue
        const ts = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN
        if (!Number.isFinite(ts)) continue
        // Newest first: once rows are older than the floor, nothing earlier qualifies.
        if (ts < sinceMs) return null
        const msg = row.message as { model?: unknown } | undefined
        const model = typeof msg?.model === "string" ? msg.model.trim() : ""
        if (!model || model === "<synthetic>" || !MODEL_ID_RE.test(model)) continue
        return model
    }
    return null
}

/**
 * A model id as a person reads it: `claude-opus-4-8` -> `opus-4-8`, a trailing
 * date stamp (`-20251001`) dropped. Anything that does not look like a Claude
 * id is shown as written rather than guessed at.
 */
export function shortModel(id: string): string {
    return id.replace(/^claude-/, "").replace(/-\d{8}$/, "")
}

/**
 * What main could read about a pane's model. `model` is the id the API answered
 * with, or null. When null, `unbound` says why no transcript was read at all:
 * "signals-off" - DevDeck cannot tell which transcript is this pane's without
 * agent signals (the local listener), so nothing will ever be reported;
 * "pending" - signals are on and the pane has not reported its session yet.
 * Absent `unbound` with a null model = bound, but no answer since it started.
 * `spawnedAt` is the process the answer is about (null: none this run).
 */
export interface ObservedModel {
    model: string | null
    spawnedAt: number | null
    unbound?: "signals-off" | "pending"
}
