/**
 * Per-pane batching of pty output before it is broadcast.
 *
 * Why: ConPTY hands node-pty output in small pieces, and each piece became one
 * `pty:data` IPC message, one renderer callback per listener and one xterm
 * write. Measured in round 8 (round-8-perf.md, experiment B): a 64 MB flood
 * across 4 visible panes was ~77k messages; batching them in an 8 ms window cut
 * that to ~1.7k and renderer CPU by 25% (4 panes) to 50% (8 panes). It is a
 * CPU/battery win under load, not a latency one - responsiveness was already
 * fine, so the design must not make it worse:
 *
 * - LEADING EDGE. The first chunk after a quiet spell goes out at once, so a
 *   keystroke's echo gets no added delay. Only chunks that arrive while a
 *   window is open wait, and for at most `windowMs`.
 * - ORDER. One queue per pane, strictly appended and sent whole, so bytes of a
 *   pane are never reordered. Panes are independent of each other.
 * - FLUSH BEFORE MEANING. Anything that tells a listener a pane changed state -
 *   its exit, its kill, its resize, a replay of its buffer - must call `flush`
 *   (or `end`) first, or the last bytes a process printed would arrive after
 *   the event that says it ended. pty.ts owns those call sites.
 * - CAP. Pending text past `maxChars` is sent early, so a flood cannot build
 *   one huge message for xterm to parse in a single task.
 *
 * Pure (no electron, no node-pty), so the ordering rules are unit-tested.
 */
export interface CoalescerOpts {
    emit: (id: string, data: string) => void
    /** How long a window stays open after it sends. Default 8 ms. */
    windowMs?: number
    /** Pending UTF-16 units that force an early send. Default 64k. */
    maxChars?: number
}

export interface Coalescer {
    /** One chunk from a pane's process. */
    push: (id: string, data: string) => void
    /** Send whatever this pane is holding, now. The window stays open. */
    flush: (id: string) => void
    /** Flush, then forget the pane: its next chunk is a leading edge again. */
    end: (id: string) => void
    /** Flush and forget every pane (quit). */
    endAll: () => void
    /** Text received but not yet sent for this pane. */
    pending: (id: string) => string
}

interface PaneState {
    parts: string[]
    size: number
    timer: ReturnType<typeof setTimeout>
}

export function createCoalescer(opts: CoalescerOpts): Coalescer {
    const windowMs = opts.windowMs ?? 8
    const maxChars = opts.maxChars ?? 64 * 1024
    const panes = new Map<string, PaneState>()

    const send = (id: string, st: PaneState): void => {
        if (!st.size) return
        const data = st.parts.length === 1 ? st.parts[0] : st.parts.join("")
        st.parts = []
        st.size = 0
        opts.emit(id, data)
    }

    // Window close: send what gathered and stay open while output keeps
    // coming; a window that closes with nothing to send ends the burst.
    const arm = (id: string): ReturnType<typeof setTimeout> => {
        const t = setTimeout(() => {
            const st = panes.get(id)
            if (!st || st.timer !== t) return
            if (st.size) {
                send(id, st)
                st.timer = arm(id)
            } else {
                panes.delete(id)
            }
        }, windowMs)
        // Never what keeps main alive at quit.
        t.unref?.()
        return t
    }

    const end = (id: string): void => {
        const st = panes.get(id)
        if (!st) return
        clearTimeout(st.timer)
        panes.delete(id)
        send(id, st)
    }

    return {
        push: (id, data) => {
            if (!data) return
            const st = panes.get(id)
            if (!st) {
                // Leading edge: idle pane, send now and open a window.
                panes.set(id, { parts: [], size: 0, timer: arm(id) })
                opts.emit(id, data)
                return
            }
            st.parts.push(data)
            st.size += data.length
            if (st.size >= maxChars) send(id, st)
        },
        flush: (id) => {
            const st = panes.get(id)
            if (st) send(id, st)
        },
        end,
        endAll: () => {
            for (const id of [...panes.keys()]) end(id)
        },
        pending: (id) => panes.get(id)?.parts.join("") ?? ""
    }
}
