/**
 * Replies a terminal emulator sends to the program by itself, as opposed to
 * input from a key. Main's pty input queue (main/ptyWriteQueue.ts) lets these
 * wait behind a draining paste instead of treating them as the user's input;
 * shared so the renderer can apply the same definition (one matcher, not two
 * drifting lists - round-9-review-B-2 N3).
 *
 * Covered: focus (CSI I / CSI O), cursor position (CSI r;c R, DECXCPR
 * CSI ? r;c R), status (CSI n / CSI ? ... n), keyboard-protocol query
 * (CSI ? flags u), device attributes (CSI ? / > / = ... c), mode reports
 * (CSI ... $y), window reports (CSI ... t), SGR and X10 mouse, OSC replies and
 * DCS replies.
 *
 * Known ambiguity: xterm encodes Shift/Ctrl+F3 as CSI 1;<mod> R, which is
 * byte-identical to a cursor-position report for row 1. It is classed as a
 * report; the cost is that such a key waits behind a paste instead of
 * stopping it.
 */
// eslint-disable-next-line no-control-regex
const REPORT = /^(?:\x1b\[[IO]|\x1b\[\??\d+;\d+(?:;\d+)?R|\x1b\[\??[\d;]*n|\x1b\[\?\d*u|\x1b\[[?>=][\d;]*c|\x1b\[\??[\d;]*\$y|\x1b\[[\d;]*t|\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[M[\s\S]{3}|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/

// eslint-disable-next-line no-control-regex
const MOUSE = /^(?:\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[M[\s\S]{3})+$/

/** One or more terminal-generated replies, and nothing else. */
export function isTerminalReport(s: string): boolean {
    return REPORT.test(s)
}

/** One or more mouse reports (SGR or X10), and nothing else. */
export function isMouseReport(s: string): boolean {
    return MOUSE.test(s)
}
