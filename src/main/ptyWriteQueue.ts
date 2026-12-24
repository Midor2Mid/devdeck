/**
 * Per-session input queue in front of `proc.write`.
 *
 * Why: `pty:input` used to hand any string, of any size, to one `proc.write`.
 * A multi-megabyte paste became one giant write into ConPTY's input pipe in a
 * single main-process task. This module bounds each write and yields between
 * them, so other panes' output, IPC and timers keep running during a big
 * paste. It does NOT give ConPTY backpressure - node-pty's Windows `write` has
 * no completion callback, and the yield is an event-loop turn, not a "the
 * pipe drained" signal. Whether a 1 MB paste lands whole is checked end to end
 * (round-9 C14), not claimed here.
 *
 * Rules, each pinned by tests/ptyWriteQueue.test.ts:
 * - SMALL IS SYNCHRONOUS. A write of <= DIRECT_MAX units while nothing is
 *   queued is one `write` call in the same task, exactly as before. Typing
 *   latency must not change because pastes got safer.
 * - ORDER. Once anything is queued, EVERY later write - a keystroke, a Ctrl+C,
 *   a remote decision token - goes behind it. Interleaving a keystroke into the
 *   middle of a paste would put it inside the bracketed-paste markers, where an
 *   agent reads it as pasted text rather than a key.
 * - NO SPLIT SURROGATES. A chunk never ends between the halves of a pair, so
 *   node-pty's UTF-8 encoding of each chunk never produces U+FFFD.
 * - DEATH DROPS. `close()` (exit/kill) or a throwing sink drops what is left,
 *   silently, and cancels the pending tick. Nothing is retried into a process
 *   that is gone, and no timer outlives the session.
 *
 * Pure (no electron, no node-pty), injectable scheduler.
 */

/** Writes up to this many UTF-16 units go straight through, synchronously. */
export const DIRECT_MAX = 8192
/** Larger writes are delivered in chunks of at most this many units. */
export const CHUNK_MAX = 4096

/** Run `fn` on a later turn; returns a canceller. */
export type Schedule = (fn: () => void) => () => void

export interface WriteQueueOpts {
    /** The real write. May throw (the process died); the queue then stops. */
    write: (data: string) => void
    /** Defaults to setImmediate: yields to I/O, adds no timer-resolution delay. */
    schedule?: Schedule
}

export interface WriteQueue {
    write: (data: string) => void
    /** Drop everything pending and refuse further writes. Idempotent. */
    close: () => void
}

const defaultSchedule: Schedule = (fn) => {
    const h = setImmediate(fn)
    return () => clearImmediate(h)
}

/**
 * End index (exclusive) of the next chunk of `s` starting at `from`: at most
 * CHUNK_MAX units, one fewer if that would split a surrogate pair.
 */
export function nextChunkEnd(s: string, from: number): number {
    let end = Math.min(from + CHUNK_MAX, s.length)
    if (end < s.length) {
        const last = s.charCodeAt(end - 1)
        // A high surrogate as the last unit means its low half is the next
        // unit: stop before it. CHUNK_MAX > 1, so the chunk is never empty.
        if (last >= 0xd800 && last <= 0xdbff) end--
    }
    return end
}

export function createWriteQueue(opts: WriteQueueOpts): WriteQueue {
    const schedule = opts.schedule ?? defaultSchedule
    /** Pending strings, oldest first; `offset` is how far into the head we are. */
    const pending: string[] = []
    let offset = 0
    let cancel: (() => void) | null = null
    let closed = false

    const close = (): void => {
        closed = true
        pending.length = 0
        offset = 0
        if (cancel) {
            cancel()
            cancel = null
        }
    }

    const sink = (data: string): boolean => {
        try {
            opts.write(data)
            return true
        } catch {
            // The process went away between our check and the write. Nothing
            // queued behind this can land either.
            close()
            return false
        }
    }

    const step = (): void => {
        cancel = null
        if (closed) return
        const head = pending[0]
        if (head === undefined) return
        let piece: string
        if (offset === 0 && head.length <= DIRECT_MAX) {
            // A small write that arrived during a drain is one unit: it is a
            // keystroke or a token, and splitting it gains nothing.
            piece = head
            pending.shift()
        } else {
            const end = nextChunkEnd(head, offset)
            piece = head.slice(offset, end)
            if (end >= head.length) {
                pending.shift()
                offset = 0
            } else {
                offset = end
            }
        }
        if (!sink(piece)) return
        if (pending.length) cancel = schedule(step)
    }

    return {
        write: (data: string): void => {
            if (closed || typeof data !== "string" || data.length === 0) return
            if (!pending.length && data.length <= DIRECT_MAX) {
                sink(data)
                return
            }
            const idle = !pending.length
            pending.push(data)
            // The first chunk of a fresh drain goes now; the yield is BETWEEN
            // chunks. If a drain is already running it picks this up in order.
            if (idle) step()
        },
        close
    }
}
