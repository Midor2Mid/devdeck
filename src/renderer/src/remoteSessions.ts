import { deckKeyStatus } from "./deck"
import type { AnySession } from "./store"
import type { RemoteSession } from "../../preload/index"

/**
 * The session snapshot main receives, with the desktop's derived status on it.
 *
 * Main forwards this to a paired phone, and the phone used to print the raw
 * `status` - so a pane restored after a restart, which has no process until it
 * mounts, read `idle` there while every desktop surface said "not running".
 * `keyStatus` is `deckKeyStatus`, the same single derivation the deck, the tab
 * strip and Mission use; main only turns it into words (shared/remoteStatus.ts).
 *
 * `status` is sent unchanged beside it, because main's prompt classifier
 * (decisions.ts) reads the raw status and must keep doing so.
 *
 * `exitOf` is a parameter, not an import, so the derivation is testable without
 * the renderer's module-level exit Map; App passes `exitCodeOf`.
 */
export function remoteSnapshot(
    sessions: readonly AnySession[],
    paneHold: Readonly<Record<string, "resume" | "restart">>,
    exitOf: (termId: string) => number | undefined
): RemoteSession[] {
    return sessions.map((s) => ({
        ...s,
        keyStatus: deckKeyStatus(s.status, exitOf(s.termId), paneHold[s.termId])
    }))
}
