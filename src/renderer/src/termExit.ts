// The renderer's record of which sessions have exited, plus the one door to the
// exit *notice* — `FASTFAIL` and `exitNotice` moved to src/shared so the main
// process can write the same notice onto the wire without importing anything out
// of `renderer/` (see src/shared/termExit.ts for what that import cost).
//
// Re-exported here, rather than repointed at every call site, because the
// renderer already imports them by this path — `components/TerminalPane.tsx`
// (`exitNotice`), `tileState.ts` (`FASTFAIL`) and three suites — the same reason
// `approval.ts` re-exports `shared/approval`. Importing either name from here or
// from `../../shared/termExit` reaches the identical binding
// (`tests/termExit.test.ts` asserts that); the Map below is renderer-only and has
// no counterpart in shared, deliberately.
// One import edge to shared/ (architectureBoundaries pins it), re-exported.
import { FASTFAIL, exitNotice } from "../../shared/termExit"
export { FASTFAIL, exitNotice }

/**
 * The code each session's process exited with, if it has exited.
 *
 * The exit notice is written into the dead pane and then gone — nothing stored
 * it, so no surface outside that terminal could tell a dead session from a
 * silent one. `isStalled`'s `alive` argument is `!!termAgents[id]`, which stays
 * true for a pane whose process died but whose tab is still open, so without
 * this every corpse also read as stalled.
 *
 * A module Map, like missionTail's tails: written from the pty stream, read by
 * a polling consumer, never React state.
 *
 * It stays in the renderer, and `shared/` must never grow a copy: main already
 * owns pty exits, so a second Map there would be filled by the next edit and
 * `exitCodeOf` would answer differently per process — the disagreement
 * 2026-09-08 spent a day removing from eleven surfaces.
 */
const exitCodes = new Map<string, number>()

/** Record the code a session's process exited with. */
export function recordExit(id: string, exitCode: number): void {
    exitCodes.set(id, exitCode)
}

/**
 * The code this session's process exited with, or undefined if it is running.
 *
 * Callers must test `!== undefined`: a clean exit is 0, which is falsy.
 */
export function exitCodeOf(id: string): number | undefined {
    return exitCodes.get(id)
}

/**
 * Forget a session's exit. Called by the store's `forget()` on close, like
 * every other per-session record, and on the first output after a respawn — a
 * pane re-run in place would otherwise read EXITED for the rest of its life.
 */
export function clearExit(id: string): void {
    exitCodes.delete(id)
    neverStarted.delete(id)
}

/** Sessions main reported as never spawned (missing shell or folder). */
const neverStarted = new Set<string>()

/** Record that nothing was ever spawned at this id (pty exit `started: false`). */
export function recordNeverStarted(id: string): void {
    neverStarted.add(id)
}

/** Whether this session's process never started at all. */
export function neverStartedOf(id: string): boolean {
    return neverStarted.has(id)
}

/**
 * What the dead-pane bar says, and whether it should offer Terminal settings.
 *
 * One sentence for every death ("This process exited") sent a user whose shell
 * never started - or was killed by antivirus on spawn - to Restart, which fails
 * the same way. The cause decides the words and the way out.
 */
export function deadBarCopy(args: {
    exitCode: number | undefined
    neverStarted: boolean
    isWindows: boolean
}): { text: string; offerSettings: boolean } {
    const { exitCode, neverStarted: never, isWindows } = args
    if (never) {
        return {
            text: "This terminal never started: its shell or folder couldn't be found. Check the details above, then fix the shell in Terminal settings.",
            offerSettings: true
        }
    }
    if (isWindows && exitCode === FASTFAIL) {
        return {
            text: "The shell was killed as it started, usually by antivirus. Allow it there, or switch shells in Terminal settings.",
            offerSettings: true
        }
    }
    if (exitCode === undefined || exitCode === 0) {
        return { text: "This process exited. Its output is above.", offerSettings: false }
    }
    return { text: `This process exited with code ${exitCode}. Its output is above.`, offerSettings: false }
}
