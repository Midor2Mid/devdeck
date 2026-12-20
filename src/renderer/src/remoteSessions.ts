import { keyStatusFor } from "./keyStatus"
import type { AnySession } from "./store"
import type { RemoteSession } from "../../preload/index"

/**
 * The session snapshot main receives, with the desktop's derived status on it.
 *
 * Main forwards this to a paired phone, and the phone used to print the raw
 * `status` - so a pane restored after a restart, which has no process until it
 * mounts, read `idle` there while every desktop surface said "not running".
 * `keyStatus` is `deckKeyStatus` reached through `keyStatusFor`, the same single
 * derivation the deck, the tab strip and Mission reach through `useKeyStatus`;
 * main only turns it into words (shared/remoteStatus.ts).
 *
 * `status` is sent unchanged beside it, because main's prompt classifier
 * (decisions.ts) reads the raw status and must keep doing so.
 *
 * `exitOf` is injectable so the derivation is testable without the renderer's
 * module-level exit Map; App passes nothing and gets `exitCodeOf`.
 */
export function remoteSnapshot(
    sessions: readonly AnySession[],
    paneHold: Readonly<Record<string, "resume" | "restart">>,
    exitOf?: (termId: string) => number | undefined
): RemoteSession[] {
    return sessions.map((s) => ({
        ...s,
        keyStatus: keyStatusFor(s, paneHold, exitOf)
    }))
}
