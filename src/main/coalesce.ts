/**
 * Overlapping calls of `fn(key)` share work, and none is answered with a run
 * that started before it was made.
 *
 * Plainly reusing the in-flight promise would do the first half only: a call
 * made right after a stage, an agent's write or a file save would get counts
 * read before that change. So a call that lands while a run is going waits
 * for one fresh run queued behind it, and every call landing in that window
 * shares that same queued run. Three overlapping `git:changeStats` calls on a
 * 2,959-file tree cost 4.9-5.4 s run side by side; here they cost at most two
 * runs back to back, and usually the second is shared by everyone.
 */
export function coalescePerKey<R>(fn: (key: string) => Promise<R>): (key: string) => Promise<R> {
    const state = new Map<string, { running: Promise<R>; next?: Promise<R> }>()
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
        const entry: { running: Promise<R>; next?: Promise<R> } = { running }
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
        // The slot is cleared by `running`'s finally, registered before this
        // then, so start() below finds it empty and claims it.
        if (!s.next) s.next = s.running.then(noop, noop).then(() => start(key))
        return s.next
    }
}
