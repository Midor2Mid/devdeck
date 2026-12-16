import { stripAnsi } from "./gate"

/**
 * What a session's recent output says about typing into it.
 *
 * Claude Code's first output in a folder it has not seen is a trust dialog, not
 * its input box, and after it can come more startup dialogs: a project
 * `.mcp.json` server approval, the bypass-permissions acknowledgement. Text
 * typed then lands in the dialog's menu, and the `\r` after it confirms the
 * highlighted default on the user's behalf. This reads the tail and names the
 * situations we can positively recognise; everything else is "other" (which
 * includes "no idea").
 */
export type PromptGate = "trust" | "approval" | "other"

const TRUST =
    /do you trust the files|one you trust|trust this folder|allow .{1,80} to work in this folder/i

/** Claude Code's other startup dialogs, each of which Enter would approve. */
const APPROVAL =
    /new mcp servers? found|mcp servers? found in \.mcp\.json|use this and all future mcp servers|bypass permissions mode/i

export function promptGate(tail: string): PromptGate {
    // Cursor-forward sequences stand in for spaces in some paints; stripAnsi
    // removes them, so collapse whitespace too before matching across them.
    // eslint-disable-next-line no-control-regex
    const text = stripAnsi(tail.replace(/\x1B\[\d*C/g, " ")).replace(/\s+/g, " ")
    if (TRUST.test(text)) return "trust"
    return APPROVAL.test(text) ? "approval" : "other"
}

/** Quiet time after output before the CLI is taken to have finished painting. */
export const PROMPT_SETTLE_MS = 600
/** Live output kept per session for promptGate to read. */
export const TAIL_BYTES = 4096
