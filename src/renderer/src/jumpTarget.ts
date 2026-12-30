/**
 * Where Ctrl+Shift+J goes. Pure, so the order is tested without a store.
 *
 * `unseen` is the deck's wants-you answer (what its count is rendered from),
 * already ranked. When that is empty the chord used to do nothing, silently,
 * while the deck key still showed "!" for a session you had opened once and
 * not answered: looking at it acknowledged it, and acknowledging took it out
 * of the jump. Seen does not change what a session IS (it is still blocked on
 * you), so a still-blocked seen session is the fallback, oldest first.
 * Null means nothing at all is waiting, and the caller says so in words.
 */
export function jumpTarget(
    unseen: readonly string[],
    seenBlocked: readonly { termId: string; since: number }[]
): string | null {
    if (unseen.length > 0) return unseen[0]
    const oldest = [...seenBlocked].sort((a, b) => a.since - b.since)[0]
    return oldest ? oldest.termId : null
}
