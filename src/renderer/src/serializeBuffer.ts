import { Terminal, type IWindowsPty } from "@xterm/xterm"
import { SerializeAddon } from "@xterm/addon-serialize"
import { SCROLLBACK_MAX_LINES } from "../../shared/scrollback"
import { chunksBySize, type SizeMark } from "../../shared/ptySizeLog"

/**
 * Parse `buffer` in a terminal that is never opened, and serialize it.
 *
 * Never attached to the DOM, so it renders nothing; and nothing subscribes to
 * its onData, so any query in the buffer (DA, DSR) that xterm answers goes
 * nowhere - in particular not to the pty.
 *
 * Parsed in the pieces main's size log cut it into, resizing between them as
 * the live pane did (shared/ptySizeLog.ts): parsed whole at the final size,
 * every ConPTY repaint after a resize scrolled its top rows into scrollback
 * again, and one `echo` came back as nine (audit2 TERMINAL-6). The resize
 * waits for the previous write's callback - `term.resize` is synchronous
 * and would otherwise apply before queued bytes were parsed.
 *
 * No store or window import, so it runs under vitest with a real xterm.
 */
export function serializeBuffer(
    buffer: string,
    cols: number,
    rows: number,
    sizes?: SizeMark[],
    windowsPty?: IWindowsPty
): Promise<string> {
    const chunks = chunksBySize(buffer, sizes, { cols, rows })
    const first = chunks[0]
    const term = new Terminal({
        cols: Math.max(2, first.cols),
        rows: Math.max(1, first.rows),
        scrollback: SCROLLBACK_MAX_LINES,
        allowProposedApi: true,
        // The pane's own two options (TerminalPane.tsx), so a resize here
        // re-wraps the buffer exactly as it did on screen.
        windowsPty,
        reflowCursorLine: true
    })
    const addon = new SerializeAddon()
    term.loadAddon(addon)
    return new Promise((resolve) => {
        const finish = (): void => {
            try {
                resolve(addon.serialize({ scrollback: SCROLLBACK_MAX_LINES, excludeModes: true, excludeAltBuffer: true }))
            } catch {
                resolve("")
            } finally {
                term.dispose()
            }
        }
        const step = (i: number): void => {
            if (i >= chunks.length) return finish()
            const c = chunks[i]
            try {
                if (c.cols !== term.cols || c.rows !== term.rows) term.resize(Math.max(2, c.cols), Math.max(1, c.rows))
            } catch {
                /* a degenerate size from an old log: parse at the size we have */
            }
            term.write(c.data, () => step(i + 1))
        }
        step(0)
    })
}
