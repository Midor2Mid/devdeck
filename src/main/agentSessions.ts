import { app } from "electron"
import { join } from "path"
import { readFileSync } from "fs"
import { atomicWrite } from "./atomic"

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

export interface AgentSessionEntry {
    /** The CLI's own session id — what `claude --resume` takes. */
    cliSessionId: string
    /** The directory the pane was running in, so a moved pane cannot match. */
    cwd: string
    /** The DevDeck agent preset id, so a repurposed pane cannot match. */
    agentId: string
    updatedAt: number
}

/** Entries kept, newest first. Same order of magnitude as attention's binding cap. */
export const MAX_ENTRIES = 200
/** Older than this and a conversation is not what anyone means by "resume". */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

type Store = Record<string, AgentSessionEntry>

let cache: Store | null = null

function file(): string {
    return join(app.getPath("userData"), "agent-sessions.json")
}

function load(): Store {
    if (cache) return cache
    try {
        const raw = JSON.parse(readFileSync(file(), "utf8")) as unknown
        cache = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Store) : {}
    } catch {
        // Absent, unreadable or corrupt are one fact here: we know nothing, and
        // every pane falls to the inference rules. Never throws on the hook path.
        cache = {}
    }
    return cache
}

function save(store: Store): void {
    cache = store
    try {
        atomicWrite(file(), JSON.stringify(store))
    } catch {
        /* a store we cannot write is a feature that degrades, not an error to raise */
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
    if (!termId || !cliSessionId) return
    const store = load()
    const prev = store[termId]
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
    return load()[termId]
}

export function all(): Store {
    return { ...load() }
}

/** Forget one pane's conversation — used when a resume proves the id is gone. */
export function forget(termId: string): void {
    const store = load()
    if (!(termId in store)) return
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
