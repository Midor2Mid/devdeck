// Per-project browser state (spec §7.1) and the dev-server pane lookup (§7.4),
// kept out of store.ts so the rules are testable without a renderer. The store
// owns the state; everything here is pure.
import { SEARCH_URL } from "../../shared/browserInput"

/** One project's browser: where it is, where it has been, what starts its server. */
export interface BrowserEntry {
    url?: string
    recents: string[]
    devCommand?: string
}

export const MAX_RECENTS = 50
export const MAX_URL_LENGTH = 2048
export const MAX_DEV_COMMAND_LENGTH = 500

/** An http(s) URL no longer than the cap; anything else is not stored. */
export function isStorableUrl(v: unknown): v is string {
    if (typeof v !== "string" || v.length > MAX_URL_LENGTH) return false
    try {
        const p = new URL(v).protocol
        return p === "http:" || p === "https:"
    } catch {
        return false
    }
}

/**
 * The command trimmed, or null when it may not be stored or typed into a shell.
 *
 * Control characters are refused rather than stripped: a newline in a command
 * written into a pty is a second command, and silently dropping it would run
 * something other than what was shown.
 */
export function validDevCommand(v: unknown): string | null {
    if (typeof v !== "string") return null
    // Tested before trimming: trim() would quietly eat a trailing CR/LF.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f-\u009f]/.test(v)) return null
    const t = v.trim()
    if (!t || t.length > MAX_DEV_COMMAND_LENGTH) return null
    return t
}

/**
 * `browserState` as read back from workspace.json. A missing or non-object
 * value is `{}`; a non-object entry is dropped; inside an entry every field is
 * validated on its own, so one bad recent does not cost the project its URL.
 */
export function restoreBrowserState(raw: unknown): Record<string, BrowserEntry> {
    const out: Record<string, BrowserEntry> = {}
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
    for (const [projectId, v] of Object.entries(raw as Record<string, unknown>)) {
        // An own "__proto__" key from JSON.parse would set the prototype here.
        if (projectId === "__proto__") continue
        if (!v || typeof v !== "object" || Array.isArray(v)) continue
        const o = v as Record<string, unknown>
        const recents: string[] = []
        if (Array.isArray(o.recents)) {
            for (const r of o.recents) {
                if (recents.length >= MAX_RECENTS) break
                if (isStorableUrl(r) && !recents.includes(r)) recents.push(r)
            }
        }
        const entry: BrowserEntry = { recents }
        if (isStorableUrl(o.url)) entry.url = o.url
        const cmd = validDevCommand(o.devCommand)
        if (cmd) entry.devCommand = cmd
        out[projectId] = entry
    }
    return out
}

/**
 * The entry after visiting `url`: it becomes current and moves to the front of
 * the recents, deduped and capped. A search-results page is current but not a
 * recent - suggestions are for places, not for queries already answered.
 * Returns the entry unchanged for a URL that may not be stored.
 */
export function visitUrl(entry: BrowserEntry | undefined, url: string): BrowserEntry {
    const base: BrowserEntry = entry ?? { recents: [] }
    if (!isStorableUrl(url)) return base
    const recents = url.startsWith(SEARCH_URL)
        ? base.recents
        : [url, ...base.recents.filter((r) => r !== url)].slice(0, MAX_RECENTS)
    return { ...base, url, recents }
}

/** The facts a dev-server lookup reads; a slice of the store's state. */
export interface PaneFacts {
    /** The project's panes, in tab order. */
    leaves: string[]
    termAgents: Record<string, string>
    termInit: Record<string, string>
    /** Whether the pane's pty is live (no recorded exit, not held). */
    isLive: (termId: string) => boolean
}

/**
 * The project's live dev-server pane, or null.
 *
 * The recorded pane wins while it lives. Otherwise a live plain-shell pane
 * launched with exactly `command` is adopted - the same dedupe as
 * `runCommandTab` - so a server the user started from Run is shown, not doubled.
 */
export function findDevServerPane(
    facts: PaneFacts,
    recorded: string | undefined,
    command: string | undefined,
    isAgent: (agentId: string | undefined) => boolean
): string | null {
    if (recorded && facts.leaves.includes(recorded) && facts.isLive(recorded)) return recorded
    if (!command) return null
    for (const id of facts.leaves) {
        if (!isAgent(facts.termAgents[id]) && facts.termInit[id] === command && facts.isLive(id)) return id
    }
    return null
}
