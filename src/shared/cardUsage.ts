/**
 * Token usage and estimated cost for ONE agent session, folded out of the
 * transcript lines the Board's activity watcher already tails for a card.
 *
 * Pure: no fs, no electron. The watcher (main/boardActivity.ts) resolves a card
 * to exactly one transcript or to none, and only ever reads it forward from an
 * offset, so this sees every line once and never re-parses a file. A card the
 * watcher could not match never reaches here, and its summary carries no
 * `usage` at all: no match shows nothing, never a guess.
 *
 * Claude Code writes one line per content block of a streamed assistant
 * message and repeats the same cumulative `usage` on each (see
 * `parseUsageLines` in main/usage.ts, which measured a 1.9x overcount from
 * counting lines). Here the stream is folded on the same identity and only the
 * GROWTH of each token class is added, so a later, more complete row of a
 * message tops up what an earlier row counted instead of counting again.
 */
import { costOf, promptTokens } from "./pricing"

/** What a card shows: the session's tokens by class, and their estimated USD. */
export interface CardUsage {
    input: number
    output: number
    cacheRead: number
    cacheCreate: number
    /** How many of `cacheCreate` went to the 1-hour cache (2x input, not 1.25x). */
    cacheCreate1h?: number
    /**
     * Estimated at local list prices (shared/pricing.ts). Never a bill. Covers
     * priced rows only: see `unpriced`.
     */
    cost: number
    /**
     * Tokens from rows whose model DevDeck has no price for. When non-zero the
     * card shows tokens without a dollar figure, because `cost` would then be
     * a partial sum presented as the whole.
     */
    unpriced?: number
}

/** A message's tokens as counted so far, kept to fold its later stream rows. */
export interface CountedMessage {
    model: string
    input: number
    output: number
    cacheRead: number
    cacheCreate: number
    cacheCreate1h: number
}

/**
 * How many message identities are remembered for folding. A streamed message's
 * rows arrive together, so a short memory folds them all; bounding it keeps the
 * per-chunk clone in `feedActivity` small however long a session runs.
 */
export const SEEN_MAX = 256

export function emptyUsage(): CardUsage {
    return { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, cacheCreate1h: 0, cost: 0, unpriced: 0 }
}

/** A token count from a transcript: a finite, non-negative number, else 0. */
function count(v: unknown): number {
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
}

function trimmed(v: unknown): string {
    return typeof v === "string" ? v.trim() : ""
}

/**
 * The row's message identity, or null. Same preference as `dedupeKey` in
 * main/usage.ts: message id + request id survive a fork's history copy.
 */
function messageKey(rec: Record<string, unknown>, msg: Record<string, unknown>): string | null {
    const messageId = trimmed(msg.id)
    const requestId = trimmed(rec.requestId)
    if (messageId && requestId) return `${messageId}:${requestId}`
    if (messageId) return `msg:${messageId}`
    const uuid = trimmed(rec.uuid)
    return uuid ? `uuid:${uuid}` : null
}

/**
 * Fold one parsed assistant transcript row into `usage`, mutating both `usage`
 * and `seen` (the caller owns cloned copies). Returns true if the row carried
 * usage, whether or not it added anything.
 */
export function foldUsageRow(usage: CardUsage, seen: Map<string, CountedMessage>, rec: Record<string, unknown>): boolean {
    const msg = rec.message
    if (typeof msg !== "object" || msg === null) return false
    const m = msg as Record<string, unknown>
    const u = m.usage
    if (typeof u !== "object" || u === null) return false
    const raw = u as Record<string, unknown>
    // The same gate main/usage.ts uses: a usage block without output_tokens is
    // not a finished-or-streaming message count.
    if (typeof raw.output_tokens !== "number") return false
    const cacheCreate = count(raw.cache_creation_input_tokens)
    const row: CountedMessage = {
        model: trimmed(m.model) || "unknown",
        input: count(raw.input_tokens),
        output: count(raw.output_tokens),
        cacheRead: count(raw.cache_read_input_tokens),
        cacheCreate,
        cacheCreate1h: oneHourWrites(raw.cache_creation, cacheCreate)
    }
    const key = messageKey(rec, m)
    const prev = key === null ? undefined : seen.get(key)
    // The growth of each class since this message was last counted (all of it,
    // for a message not seen before). Never negative: an earlier row is
    // unfinished, not wrong, so a smaller later figure takes nothing back.
    const add: CountedMessage = {
        model: row.model,
        input: Math.max(0, row.input - (prev?.input ?? 0)),
        output: Math.max(0, row.output - (prev?.output ?? 0)),
        cacheRead: Math.max(0, row.cacheRead - (prev?.cacheRead ?? 0)),
        cacheCreate: Math.max(0, row.cacheCreate - (prev?.cacheCreate ?? 0)),
        cacheCreate1h: Math.max(0, row.cacheCreate1h - (prev?.cacheCreate1h ?? 0))
    }
    usage.input += add.input
    usage.output += add.output
    usage.cacheRead += add.cacheRead
    usage.cacheCreate += add.cacheCreate
    usage.cacheCreate1h = (usage.cacheCreate1h ?? 0) + add.cacheCreate1h
    // Priced at the row's own model, so a session that switches model mid-way
    // prices each message at the rate it actually ran at. The prompt size is
    // the whole row's: Haiku 5.5's long-prompt tier belongs to the request.
    const cost = costOf(add, promptTokens(row))
    if (cost === null) usage.unpriced = (usage.unpriced ?? 0) + add.input + add.output + add.cacheRead + add.cacheCreate
    else usage.cost += cost
    if (key !== null) {
        const next: CountedMessage = prev
            ? {
                  model: row.model,
                  input: Math.max(prev.input, row.input),
                  output: Math.max(prev.output, row.output),
                  cacheRead: Math.max(prev.cacheRead, row.cacheRead),
                  cacheCreate: Math.max(prev.cacheCreate, row.cacheCreate),
                  cacheCreate1h: Math.max(prev.cacheCreate1h, row.cacheCreate1h)
              }
            : row
        // Delete first so a re-seen key moves to the young end of the order.
        seen.delete(key)
        seen.set(key, next)
        while (seen.size > SEEN_MAX) {
            const oldest = seen.keys().next().value
            if (oldest === undefined) break
            seen.delete(oldest)
        }
    }
    return true
}

/**
 * How many of a row's `cacheCreate` tokens went to the 1-hour cache, from
 * `usage.cache_creation.ephemeral_1h_input_tokens`. A row without the split
 * reports 0, so its writes price as 5-minute: the API's default TTL, and the
 * choice that can only understate. Clamped to the row's total.
 */
function oneHourWrites(split: unknown, cacheCreate: number): number {
    if (typeof split !== "object" || split === null) return 0
    return Math.min(count((split as Record<string, unknown>).ephemeral_1h_input_tokens), cacheCreate)
}

/** Total tokens across every class. */
export function usageTokens(u: CardUsage): number {
    return u.input + u.output + u.cacheRead + u.cacheCreate
}

/** Validator for a persisted or pushed `CardUsage`. */
export function isCardUsage(v: unknown): v is CardUsage {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false
    const o = v as Record<string, unknown>
    const tokens = (x: unknown): boolean => typeof x === "number" && Number.isSafeInteger(x) && x >= 0
    return (
        tokens(o.input) &&
        tokens(o.output) &&
        tokens(o.cacheRead) &&
        tokens(o.cacheCreate) &&
        // Optional: summaries persisted before these fields existed stay valid.
        (o.cacheCreate1h === undefined || tokens(o.cacheCreate1h)) &&
        (o.unpriced === undefined || tokens(o.unpriced)) &&
        typeof o.cost === "number" &&
        Number.isFinite(o.cost) &&
        o.cost >= 0
    )
}

/** Sum the matched sessions' usage across cards. Null when none had any. */
export function sumUsage(list: Array<CardUsage | undefined>): { usage: CardUsage; cards: number } | null {
    const total = emptyUsage()
    let cards = 0
    for (const u of list) {
        if (!u) continue
        cards++
        total.input += u.input
        total.output += u.output
        total.cacheRead += u.cacheRead
        total.cacheCreate += u.cacheCreate
        total.cacheCreate1h = (total.cacheCreate1h ?? 0) + (u.cacheCreate1h ?? 0)
        total.cost += u.cost
        total.unpriced = (total.unpriced ?? 0) + (u.unpriced ?? 0)
    }
    return cards ? { usage: total, cards } : null
}

/**
 * Compact token count for a dense row: 950, 12.3k, 4.1M. Tokens on a card are
 * a magnitude, not a ledger entry; the exact figure lives in the tooltip.
 */
export function formatTokens(n: number): string {
    if (n < 1000) return String(n)
    // 999,950 would round to "1000k"; from there on it is millions.
    if (n < 999_500) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
    return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`
}
