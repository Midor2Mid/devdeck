/**
 * The smallest terminal grid DevDeck will hand to a pty.
 *
 * Not a style preference: ConPTY keeps no scrollback, only a screen exactly
 * the pty's size, and it REFLOWS that screen on every resize. Narrow it far
 * enough and the reflowed lines no longer fit in its rows, so the top of the
 * screen is discarded inside conhost - and the repaint it sends afterwards
 * (`ESC[H` + the survivors + `ESC[K` on every other row) overpaints the pane
 * and, through main's kept buffer, the saved scrollback. Widening again
 * cannot bring the lines back; conhost no longer has them.
 *
 * Measured (round 8): "Split right" on a 180x40 pane sent 180x40 -> 2x40 ->
 * 90x40. The 2x40 came from FitAddon fitting a pane box that the split had
 * mounted but not yet laid out: its own floor is 2 cols x 1 row, which is
 * what an empty box proposes. A 152-char prompt at 2 cols is 77 rows, so the
 * whole screen except the prompt's last row was gone before 90x40 arrived.
 * The same steps with only the 2x40 removed (node-pty, no DevDeck) keep
 * everything.
 *
 * The floor sits just above FitAddon's: SplitView's panes have a 120px
 * minimum, which at the largest terminal font (28px) still holds about six
 * columns and three rows, so no pane a user can actually make is refused.
 *
 * It is a floor against degenerate sizes, not a guard against reflow loss: a
 * real small grid (a narrow pane, or a paired phone's "fit" at ~20 columns)
 * against a long prompt and a full screen can still make ConPTY discard rows.
 */
export const MIN_PTY_COLS = 4
export const MIN_PTY_ROWS = 2

/** True when `cols` x `rows` is a grid a real, laid-out pane could have. */
export function isUsableGrid(cols: unknown, rows: unknown): boolean {
    return (
        typeof cols === "number" &&
        typeof rows === "number" &&
        Number.isInteger(cols) &&
        Number.isInteger(rows) &&
        cols >= MIN_PTY_COLS &&
        rows >= MIN_PTY_ROWS
    )
}
