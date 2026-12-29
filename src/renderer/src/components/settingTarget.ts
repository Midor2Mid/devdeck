/** What can take focus inside a setting row whose labelled element cannot. */
const FOCUSABLE = 'input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * Land on a setting picked from the palette: scroll its row into view, focus
 * its control and mark the row with `.setting-target` (the selected-list-row
 * stripe, see styles.css). The mark is static - no flash, so it holds under
 * reduced motion - and goes on the next press, key or wheel inside `root`, the
 * moment the user does anything of their own.
 *
 * `id` is a settingsIndex id: the control itself, or a label naming a group
 * (Theme, Style, Accent), in which case the row's first control takes focus.
 * An id that is not on screen does nothing - the section is still open, which
 * is the honest part of the answer. Returns the un-marker, for unmount.
 */
export function focusSettingRow(id: string, root: HTMLElement | null): () => void {
    const el = root ? document.getElementById(id) : null
    if (!root || !el || !root.contains(el)) return () => {}
    const row = el.closest<HTMLElement>(".setting-row") ?? el
    // Centred, not "nearest": a row pinned to the scroller's bottom edge reads
    // as cut off, and centring leaves its hint (the line under it) in view.
    row.scrollIntoView({ block: "center" })
    const control = el.matches(FOCUSABLE) ? el : row.querySelector<HTMLElement>(FOCUSABLE)
    control?.focus({ preventScroll: true })
    row.classList.add("setting-target")
    const events = ["pointerdown", "keydown", "wheel"] as const
    const clear = (): void => {
        row.classList.remove("setting-target")
        for (const t of events) root.removeEventListener(t, clear, true)
    }
    for (const t of events) root.addEventListener(t, clear, { capture: true, passive: true })
    return clear
}
