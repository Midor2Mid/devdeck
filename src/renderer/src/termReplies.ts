/**
 * True when `data` is entirely one of xterm's own automatic replies to a
 * terminal query, not something the user typed. `term.onData` fires for both.
 *
 * - Device Attributes: `ESC [ ? 1 ; 2 c`, `ESC [ > 0 ; 276 ; 0 c`
 * - Cursor Position Report: `ESC [ row ; col R`
 * - Focus report (mode 1004): `ESC [ I` / `ESC [ O`
 *
 * Real keys (arrows `ESC [ A`, Enter, letters, pasted text) are not matched.
 */
export function isTerminalAutoReply(data: string): boolean {
    return /^\x1b\[[?>]?[\d;]*c$/.test(data) || /^\x1b\[\d+;\d+R$/.test(data) || /^\x1b\[[IO]$/.test(data)
}
