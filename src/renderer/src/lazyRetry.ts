/**
 * A lazy component that can be retried after its chunk failed to load.
 *
 * `React.lazy` caches its promise, rejection included: once a chunk read fails
 * (an AV scan holding the file, an update swapping files under a running
 * window) every later render re-throws the same error, so RegionBoundary's
 * "Try again" and "switch away and back to retry" would be false promises.
 * This keeps the current lazy in a slot and builds a fresh one when the load
 * rejects, so the next mount really imports again.
 *
 * `make` is `React.lazy` in the app and a recorder in the test; that is the
 * only reason it is a parameter.
 */
export function retryableLazy<M, L>(
    load: () => Promise<M>,
    make: (factory: () => Promise<M>) => L
): { current: () => L } {
    let comp: L
    const build = (): L =>
        make(() =>
            load().catch((err: unknown) => {
                // Replace before re-throwing: the boundary renders the error
                // now, and its retry renders whatever `current()` is then.
                comp = build()
                throw err
            })
        )
    comp = build()
    return { current: () => comp }
}
