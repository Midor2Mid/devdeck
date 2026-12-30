/**
 * Overlapping calls of `fn(key)` share work, and none is answered with a run
 * that started before it was made.
 *
 * Plainly reusing the in-flight promise would do the first half only: a call
 * made right after a stage, an agent's write or a file save would get counts
 * read before that change. So a call that lands while a run is going waits
 * for one fresh run queued behind it, and every call landing in that window
 * shares that same queued run. A call within `joinMs` of a run's start joins
 * that run outright. A change in those few ms may or may not be in its answer
 * (git reads the tree over the whole run anyway), a staleness small enough to
 * accept; queueing such calls instead made three simultaneous asks two back-to-back runs
 * (measured 6.3 s, against 4.6-4.8 s for three side by side and ~3.2 s for one).
 */
export function coalescePerKey<R>(
    fn: (key: string) => Promise<R>,
    { joinMs = 50, now = () => Date.now() }: { joinMs?: number; now?: () => number } = {}
): (key: string) => Promise<R> {
    type Entry = { running: Promise<R>; startedAt: number; next?: Promise<R> }
    const state = new Map<string, Entry>()
    const noop = (): void => {}

    const start = (key: string): Promise<R> => {
        // A synchronous throw from fn becomes a rejection like any other, and
        // still clears the slot.
        let running: Promise<R>
        try {
            running = fn(key)
        } catch (e) {
            running = Promise.reject(e)
        }
        const entry: Entry = { running, startedAt: now() }
        state.set(key, entry)
        running
            .finally(() => {
                if (state.get(key) === entry) state.delete(key)
            })
            .catch(noop)
        return running
    }

    return (key) => {
        const s = state.get(key)
        if (!s) return start(key)
        if (now() - s.startedAt <= joinMs) return s.running
        // The slot is cleared by `running`'s finally, registered before this
        // then, so start() below finds it empty and claims it.
        if (!s.next) s.next = s.running.then(noop, noop).then(() => start(key))
        return s.next
    }
}
