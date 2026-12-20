/**
 * What the phone says about a session, decided on the host.
 *
 * The phone used to print the raw `status` - `idle`, `attention` - and had no
 * form for "nothing is running", so a pane restored after a restart (no process
 * until it mounts) read `idle` on the phone: the resting form of a LIVE agent,
 * the exact lie `deckKeyStatus` closed on the desktop.
 *
 * The phone does not re-derive. The renderer runs the desktop's one derivation
 * (`deckKeyStatus`, which is the only place that knows about `paneHold` and exit
 * codes) and sends the result as `keyStatus`; main turns that into the words
 * below and puts both on the wire. The phone renders what it is given. A second
 * derivation on the phone is how two surfaces come to describe one session two
 * ways, and the phone cannot see a pane hold anyway.
 *
 * Pure and dependency-free so main (server.ts), the renderer (the snapshot it
 * sends) and the tests can all reach it.
 */

/** The desktop's derived status (`DeckKeyStatus` in renderer/deck.ts), restated as a wire contract. */
export type RemoteKeyStatus = "working" | "idle" | "attention" | "waiting" | "not-running"

const KEY_STATUSES: ReadonlySet<string> = new Set<RemoteKeyStatus>([
    "working",
    "idle",
    "attention",
    "waiting",
    "not-running"
])

/**
 * The status the phone shows for one session.
 *
 * `keyStatus` is the renderer's derived value and wins whenever it is a word
 * this contract knows. The raw `status` is only a fallback for a snapshot that
 * did not carry one (nothing in this app sends such a snapshot; it is here so a
 * malformed push degrades to the old behaviour instead of to garbage on the
 * phone). Anything else is "idle" - the phone has to draw something, and the
 * dot's class is built from this string, so it must never be caller text.
 */
export function remoteKeyStatus(s: { status?: unknown; keyStatus?: unknown }): RemoteKeyStatus {
    if (typeof s.keyStatus === "string" && KEY_STATUSES.has(s.keyStatus)) return s.keyStatus as RemoteKeyStatus
    if (typeof s.status === "string" && KEY_STATUSES.has(s.status) && s.status !== "not-running")
        return s.status as RemoteKeyStatus
    return "idle"
}

/**
 * The desktop's words for a derived status.
 *
 * `needs you` / `waiting for you` are DESIGN.md's fixed words (renderer
 * `blockedWord`), and `not running` is `deckKeyStatusLabel`'s. The other two are
 * the status itself, as the desktop prints them. `tests/remoteStatus.test.ts`
 * asserts these agree with the renderer's functions, so the phone cannot drift
 * from the desktop without a red test.
 */
export function remoteStatusWord(k: RemoteKeyStatus): string {
    switch (k) {
        case "attention":
            return "needs you"
        case "waiting":
            return "waiting for you"
        case "not-running":
            return "not running"
        default:
            return k
    }
}
