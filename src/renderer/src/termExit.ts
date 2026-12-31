// The renderer's record of which sessions have exited, plus the one door to the
// exit *notice* — `FASTFAIL` and `exitNotice` moved to src/shared so the main
// process can write the same notice onto the wire without importing anything out
// of `renderer/` (see src/shared/termExit.ts for what that import cost).
import { prepareForDisk } from "../../shared/scrollback"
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

/** Sessions main reported as never spawned, and what was missing when it said. */
const neverStarted = new Map<string, "shell" | "cwd" | undefined>()

/** Record that nothing was ever spawned at this id (pty exit `started: false`). */
export function recordNeverStarted(id: string, reason?: "shell" | "cwd"): void {
    neverStarted.set(id, reason)
}

/** What was missing for a never-started session: undefined when not known. */
export function neverStartedReason(id: string): "shell" | "cwd" | undefined {
    return neverStarted.get(id)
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
    /** What was missing, when main said (pty exit `reason`). */
    missing?: "shell" | "cwd"
    isWindows: boolean
}): DeadBarCopy {
    const c = deadBarText(args)
    // Restart takes the accent only when it can work: after a normal exit.
    // When the shell never started, or antivirus killed it, restarting repeats
    // the failure - the act is the fix (Locate, or Terminal settings), and the
    // accent on Restart pointed at the one button that could not help.
    return { ...c, offerLocate: args.neverStarted && args.missing === "cwd", restartIsAct: !args.neverStarted && !c.offerSettings }
}

export interface DeadBarCopy {
    text: string
    offerSettings: boolean
    /** The pane's folder is gone: offer the banner's Locate… beside Restart. */
    offerLocate: boolean
    /** Restart is the act (accent fill); false renders it as a ghost. */
    restartIsAct: boolean
}

function deadBarText(args: {
    exitCode: number | undefined
    neverStarted: boolean
    missing?: "shell" | "cwd"
    isWindows: boolean
}): { text: string; offerSettings: boolean } {
    const { exitCode, neverStarted: never, isWindows } = args
    if (never && args.missing === "cwd") {
        return {
            text: "This terminal never started: its folder isn't there. Use Locate… to point DevDeck at it, then Restart.",
            offerSettings: false
        }
    }
    if (never && args.missing === "shell") {
        return {
            text: "This terminal never started: its shell couldn't be started. Check the details above, then fix the shell in Terminal settings.",
            offerSettings: true
        }
    }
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
    // The code even when it is 0: "exited" alone does not say whether it
    // failed, and the bar is now the only place the exit is stated while it
    // is up (TerminalPane writes the in-terminal line on restart instead).
    if (exitCode === undefined) {
        return { text: "This process exited. Its output is above.", offerSettings: false }
    }
    return { text: `This process exited with code ${codeLabel(exitCode)}. Its output is above.`, offerSettings: false }
}

/**
 * An exit code as a person reads it, on the dead bar and the restart marker:
 * the same string as the Mission tile's chip (`codeShort`) - decimal for a
 * process's own code, hex for a Windows status, the form you search for
 * (0xC0000409). The signed decimal it used to lead with is read by nobody.
 */
export function codeLabel(exitCode: number): string {
    return codeShort(exitCode)
}

/** The code as Windows writes a status: `0xC000013A`. */
export function codeHex(exitCode: number): string {
    return "0x" + (exitCode >>> 0).toString(16).toUpperCase()
}

/**
 * The short form, for a chip with room for one number: the decimal for a
 * process's own code (0-255), the hex for a Windows status. A signed
 * `-1073741510` is neither searchable nor readable at chip size.
 */
export function codeShort(exitCode: number): string {
    return exitCode >= 0 && exitCode <= 255 ? String(exitCode) : codeHex(exitCode)
}

/**
 * The dim line written into a dead pane's scrollback when it is restarted,
 * marking where the old process's output ends and the new one's begins.
 *
 * Written on restart rather than on exit: while the pane is dead the dead bar
 * states the exit, and the terminal saying "[process exited]" under a bar that
 * says "This process exited" stated one fact twice. The marker still has a job
 * once the bar is gone - without it, two processes' output runs together.
 * One line: the antivirus hint in `exitNotice` was for the bar-less pane, and
 * the bar has said it by now.
 */
export function restartBoundary(exitCode: number): string {
    return `[process exited with code ${codeLabel(exitCode)}]`
}

/** The dim line between a dead process's output and its replacement's. */
export function restartBoundaryLine(exitCode: number | undefined): string {
    return (
        "\r\n\x1b[90m" +
        (exitCode === undefined ? "[process exited]" : restartBoundary(exitCode)) +
        "\x1b[0m\r\n"
    )
}

/**
 * One blank row per visible row, then the cursor home: written after the kept
 * output so the clear a new ConPTY process opens with erases blanks, and what
 * was on screen is in the scrollback when you scroll up.
 *
 * The cursor goes home because the grid grows right after a restart (the dead
 * bar's reserved rows come back): xterm fills new rows by pulling lines back
 * down out of the scrollback while the cursor sits on the bottom row, and the
 * new process's clear then erased exactly the output this kept. With the
 * cursor on the top row it adds blank rows instead.
 *
 * Not `inheritCursor`, although that keeps the screen too: a process started
 * at the cursor paints at rows it assumes are already there, so replaying its
 * buffer into a remounted pane (a split, the Grid) stacked copies of the prompt.
 * A process that starts with a clear replays cleanly anywhere.
 */
export function scrollPast(rows: number): string {
    return "\r\n".repeat(Math.max(0, rows)) + "\x1b[H"
}

/**
 * What a restarted pane carries for a remount: its screen and scrollback as
 * they stood when Restart was pressed (serialized, then sanitized and capped
 * the way saved scrollback is, since it is written into a live terminal), and
 * the boundary line under it. "" when there was nothing to keep.
 *
 * The whole screen, not just the dead process's bytes: it already holds any
 * restored block and every earlier restart, so a remount writes this INSTEAD
 * of the restored block, never as well.
 */
export function carryText(serialized: string, exitCode: number | undefined): string {
    const kept = prepareForDisk(serialized)
    return kept ? kept + "\x1b[0m" + restartBoundaryLine(exitCode) : ""
}

/**
 * Each restarted pane's carried output (see `carryText`). A module Map like
 * the exit codes above: a pane remounts on a split or a Grid switch, and its
 * xterm - the only other place this text lived - goes with it.
 */
const carries = new Map<string, string>()

/** What a remount writes back before the live process replays; "" for none. */
export function carryOf(id: string): string {
    return carries.get(id) ?? ""
}

/** Record what `id` carries from now on (see `carryText`); "" forgets it. */
export function setCarry(id: string, text: string): void {
    if (text) carries.set(id, text)
    else carries.delete(id)
}

/**
 * Forget a pane's carried output - on close only. Not part of `clearExit`,
 * which also runs on the new process's first output, exactly when the carry
 * starts to matter.
 */
export function forgetCarry(id: string): void {
    carries.delete(id)
}
