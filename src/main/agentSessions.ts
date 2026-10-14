import { app } from "electron"
import { join } from "path"
import { readFileSync } from "fs"
import { atomicWrite } from "./atomic"
import { SESSION_ID_RE as SESSION_ID } from "../shared/paths"
// The payload type lives beside the other IPC payloads in preload (see the note
// on `AgentSessionEntry` there); re-exported so this module's callers and tests
// keep one import path.
import type { AgentSessionEntry } from "../preload/index"
export type { AgentSessionEntry }

/**
 * Which CLI conversation each pane was last having.
 *
 * `attention.ts` already learns this — a hook that matches EXACTLY tells us the
 * CLI's own session id for a pane — but it keeps it in a map it deliberately
 * prunes the moment the pane stops being live. That is right for attribution
 * (a hook from a dead pane must not resolve) and exactly backwards for resume,
 * where a dead pane is the only pane that matters. So this is a second store
 * with the opposite lifetime, not a widening of the first one.
 *
 * What it must never become: a guess. Only the `session-env` branch of
 * `attribute()` writes here, which is the one match that is exact by
 * construction. A cwd-matched hook is an addressing lookup, and writing it here
 * would turn "probably this pane" into a launch command.
 */

/** Entries kept, newest first. Same order of magnitude as attention's binding cap. */
export const MAX_ENTRIES = 200
/** Older than this and a conversation is not what anyone means by "resume". */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

type Store = Record<string, AgentSessionEntry>

/**
 * `SESSION_ID` (shared/paths.ts) is the CLI's session id shape. The id becomes a
 * `--resume` argument, so anything else - including an id that starts with "-" -
 * is refused on the way in (record) and on the way out (load), whether it came
 * from the hook body or from a hand-edited file.
 */

let cache: Store | null = null

function own(store: Store, termId: string): boolean {
    return Object.prototype.hasOwnProperty.call(store, termId)
}

/** True only for a fully-formed entry; anything else is dropped on load. */
function isEntry(v: unknown): v is AgentSessionEntry {
    if (!v || typeof v !== "object") return false
    const e = v as Record<string, unknown>
    return (
        typeof e.cliSessionId === "string" &&
        SESSION_ID.test(e.cliSessionId) &&
        typeof e.cwd === "string" &&
        typeof e.agentId === "string" &&
        typeof e.updatedAt === "number" &&
        Number.isFinite(e.updatedAt)
    )
}

function file(): string {
    return join(app.getPath("userData"), "agent-sessions.json")
}

function load(): Store {
    if (cache) return cache
    try {
        const raw = JSON.parse(readFileSync(file(), "utf8")) as unknown
        // Null prototype: a hand-edited "__proto__" key is then an ordinary key.
        cache = Object.create(null) as Store
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            // Per-entry, not per-file: one hand-edited entry must not cost the rest.
            for (const [termId, entry] of Object.entries(raw as Record<string, unknown>)) {
                if (isEntry(entry)) cache[termId] = entry
            }
        }
    } catch {
        // Absent, unreadable or corrupt are one fact here: we know nothing, and
        // every pane falls to the inference rules. Never throws on the hook path.
        cache = Object.create(null) as Store
    }
    return cache
}

function save(store: Store): void {
    cache = store
    try {
        atomicWrite(file(), JSON.stringify(store))
    } catch (err) {
        // A store we cannot write is a feature that degrades, not an error to raise.
        console.warn(`[agentSessions] could not write agent-sessions.json: ${(err as Error).message}`)
    }
}

/**
 * Drop what is too old, then what is beyond the cap, newest first.
 *
 * Pure and exported so the policy is testable without a filesystem. A stale
 * entry is harmless — resuming validates it — so this is hygiene, not
 * correctness.
 */
export function prune(entries: Store, now: number): Store {
    const fresh = Object.entries(entries).filter(([, e]) => now - e.updatedAt <= MAX_AGE_MS)
    fresh.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    return Object.fromEntries(fresh.slice(0, MAX_ENTRIES))
}

/**
 * Record that `termId` is having conversation `cliSessionId`.
 *
 * Called from the hook path, which is hot: a write only happens when the value
 * actually changed, so hook traffic does not become disk traffic.
 */
export function record(
    termId: string,
    cliSessionId: string,
    cwd: string,
    agentId: string,
    now = Date.now()
): void {
    if (!termId || typeof cliSessionId !== "string" || !SESSION_ID.test(cliSessionId)) return
    if (typeof cwd !== "string" || typeof agentId !== "string") return
    const store = load()
    const prev = own(store, termId) ? store[termId] : undefined
    if (
        prev &&
        prev.cliSessionId === cliSessionId &&
        prev.cwd === cwd &&
        prev.agentId === agentId
    ) {
        return
    }
    save(prune({ ...store, [termId]: { cliSessionId, cwd, agentId, updatedAt: now } }, now))
}

export function get(termId: string): AgentSessionEntry | undefined {
    // Own properties only: "constructor" and "__proto__" are not panes.
    const store = load()
    return own(store, termId) ? store[termId] : undefined
}

export function all(): Store {
    return { ...load() }
}

/** Forget one pane's conversation — used when its transcript is no longer on disk. */
export function forget(termId: string): void {
    const store = load()
    if (!own(store, termId)) return
    const next = { ...store }
    delete next[termId]
    save(next)
}

/**
 * Test seam: drop the cache so the next read hits the file again.
 *
 * `null`, not `{}` — a test that writes a store and then asserts on how it is
 * read back needs the read to happen. Isolation between tests comes from
 * deleting the file, not from pretending it is empty.
 */
export function __resetForTest(): void {
    cache = null
}
