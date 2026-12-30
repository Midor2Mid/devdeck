const FOCUSABLE =
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/** The controls in `el` that Tab can reach, in order. */
export function focusables(el: HTMLElement): HTMLElement[] {
    return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null)
}

/**
 * Keep Tab inside the dialog `el`: past the last control it goes back to the
 * first, and the other way round. Without it Tab walks into the page behind,
 * where the next keys can land in a live terminal. Takes React's key event or
 * the browser's; does nothing for other keys.
 */
export function keepTabInside(
    el: HTMLElement,
    e: { key: string; shiftKey: boolean; preventDefault: () => void }
): void {
    if (e.key !== "Tab") return
    const f = focusables(el)
    if (f.length === 0) {
        e.preventDefault()
        return
    }
    const active = document.activeElement
    // Shift+Tab from the dialog itself, where many of them put focus on open.
    if (e.shiftKey && (active === f[0] || active === el)) {
        e.preventDefault()
        f[f.length - 1].focus()
    } else if (!e.shiftKey && active === f[f.length - 1]) {
        e.preventDefault()
        f[0].focus()
    }
}
