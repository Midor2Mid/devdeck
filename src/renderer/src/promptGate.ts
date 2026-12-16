import { stripAnsi } from "./gate"

/**
 * What a session's recent output says about typing into it.
 *
 * Claude Code's first output in a folder it has not seen is a trust dialog, not
 * its input box. A task typed then lands in the dialog's menu and is lost, so
 * "the first byte arrived" is not "ready". This reads the tail and names the
 * one situation we can positively recognise; everything else is "other" (which
 * includes "no idea" - the caller's settle window is the guard for that).
 */
export type PromptGate = "trust" | "other"

const TRUST =
    /do you trust the files|one you trust|trust this folder|allow .{1,80} to work in this folder/i

export function promptGate(tail: string): PromptGate {
    // Cursor-forward sequences stand in for spaces in some paints; stripAnsi
    // removes them, so collapse whitespace too before matching across them.
    // eslint-disable-next-line no-control-regex
    const text = stripAnsi(tail.replace(/\x1B\[\d*C/g, " ")).replace(/\s+/g, " ")
    return TRUST.test(text) ? "trust" : "other"
}

/** Quiet time after output before the CLI is taken to have finished painting. */
export const PROMPT_SETTLE_MS = 600
/** How long a trust dialog may sit unanswered before the task is given up on. */
export const TRUST_HOLD_MS = 10 * 60 * 1000
/** Live output kept per session for promptGate to read. */
export const TAIL_BYTES = 4096
