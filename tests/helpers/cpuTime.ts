/**
 * CPU milliseconds this process spent inside `fn`. Test helper.
 *
 * For tests that prove code is not quadratic. A clock also counts the time the
 * process spends waiting for its turn, so on a busy machine fast code reads as
 * slow. Synchronous `fn` only: across an `await`, other work would be counted.
 */
export function cpuMs(fn: () => void): number {
    const before = process.cpuUsage()
    fn()
    const used = process.cpuUsage(before)
    return (used.user + used.system) / 1000
}
