/**
 * The decisions behind the one dismiss behaviour every popover and menu shares
 * (`usePopover`). Pure, so they are tested without a renderer.
 */

/**
 * What a pointer press does to an open popover.
 *
 * - inside the popover, or on the control that opened it: nothing here (the
 *   control's own click toggles it shut, which is why it must not close first
 *   and then reopen on the same click)
 * - anywhere else: close, and let the press go on to whatever it landed on
 *
 * The second half is the point. The old popovers put an invisible full-window
 * backdrop behind themselves, so the click that "closed the menu" was spent on
 * the backdrop: the user clicked Move forward, the menu closed, and nothing
 * moved (audit2 CONTROLS-4, NEWUSER-7). The one exception is a press on a bare
 * scrim - the dimmed backdrop of a drawer below - which aims at nothing, and
 * passing it on would close a second layer with the same press: `swallow`.
 */
export type OutsidePress = "ignore" | "close" | "close-swallow"

export function outsidePress(p: { inPopover: boolean; onAnchor: boolean; onScrim: boolean }): OutsidePress {
    if (p.inPopover || p.onAnchor) return "ignore"
    return p.onScrim ? "close-swallow" : "close"
}

/**
 * Whether closing a popover should put focus back where it was.
 *
 * Yes when focus is still inside the popover (Escape, a chosen item) or has
 * fallen to <body> because the focused element was removed with it. No when
 * the user has already put focus somewhere else - the outside press that
 * closed the popover landed on a field, and pulling focus back to the trigger
 * would undo the very click we just let through.
 */
export function shouldRestoreFocus(p: { activeInPopover: boolean; activeIsBody: boolean }): boolean {
    return p.activeInPopover || p.activeIsBody
}

/**
 * Keys that move focus on purpose. A tooltip shows on focus only when focus
 * arrived by one of these: programmatic focus (a modal's autofocus, focus
 * returning to the trigger after Escape) is not the user asking what a control
 * is, and showing a tip then is how a stale "More" ended up painted beside the
 * Keyboard shortcuts window it had just opened (CONTROLS-3).
 */
export function isNavigationKey(key: string): boolean {
    return (
        key === "Tab" ||
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "ArrowLeft" ||
        key === "ArrowRight" ||
        key === "Home" ||
        key === "End" ||
        key === "F6"
    )
}
