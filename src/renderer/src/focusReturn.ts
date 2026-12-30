/**
 * Where focus goes when a window opened FROM ANOTHER WINDOW closes.
 *
 * A `Modal` returns focus to whatever was focused when it opened. Opened from
 * the palette that is nothing: the palette runs the command and unmounts in
 * the same commit, so by the time the modal's effect reads
 * `document.activeElement` the palette's input is gone and it reads <body>.
 * Esc from Settings opened as "Settings: Pipelines" left focus on <body>,
 * while the deck's Settings button got its focus back (ux 2027-01-05 #1).
 *
 * The palette hands its own opener over as it runs a command; the next modal
 * to open in the same task takes it. A hand-off nobody takes expires, so a
 * modal opened later by something else cannot inherit a stale target.
 */

type Focusable = { isConnected?: boolean }

let pending: Focusable | null = null

/** Offer `target` to the window the current command is about to open. */
export function handOffFocus(target: Focusable | null): void {
    pending = target
    // Anything that does not open in this task never takes it.
    setTimeout(() => {
        if (pending === target) pending = null
    }, 0)
}

/**
 * The element a newly opened window should return focus to: a live hand-off,
 * else `fallback` (normally `document.activeElement`). A hand-off is taken
 * once. A disconnected target is no target, and the fallback stands.
 */
export function takeFocusReturn<T>(fallback: T): T {
    const p = pending
    pending = null
    if (p && p.isConnected !== false) return p as T
    return fallback
}
