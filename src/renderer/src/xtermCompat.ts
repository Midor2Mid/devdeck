import type { IWindowsPty } from "@xterm/xterm"

/**
 * xterm's `windowsPty` option for this machine, shared by every pane and by
 * the off-screen terminal that re-parses a kept buffer, so the two treat
 * ConPTY's output the same way (audit2 TERMINAL-5/6).
 *
 * Without it xterm assumes a Unix pty: when a pane grows taller it pulls rows
 * back out of scrollback into the top of the screen, while ConPTY adds the new
 * rows at the bottom and keeps addressing the prompt by its old row. On builds
 * at or past 21376 xterm keeps its own reflow; older builds get its Windows
 * wrapping heuristics instead. The off-screen parse must use the same option
 * or it re-wraps a kept buffer differently from the pane that showed it.
 */
export function windowsPtyOption(): IWindowsPty | undefined {
    const build = window.api.windowsBuild
    return build ? { backend: "conpty", buildNumber: build } : undefined
}
