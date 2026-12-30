import { useGlossary } from "./components/GlossaryModal"
import { modalOpen } from "./overlayStack"
import { useStore } from "./store"

/**
 * Close the help windows, which paint over the palette, search and review.
 * Returns whether one was up: the key that called this then shows its own
 * window rather than toggling one that was out of sight.
 */
export function closeHelp(): boolean {
    const g = useGlossary.getState()
    const s = useStore.getState()
    const wasOpen = g.open || s.shortcutsOpen
    if (g.open) g.setOpen(false)
    if (s.shortcutsOpen) s.setShortcutsOpen(false)
    return wasOpen
}

/**
 * Close the help windows and the palette, search and review: for a key whose
 * own surface sits in the page, underneath all of them. Returns whether any
 * was up, for the same reason as `closeHelp`.
 */
export function closeWindows(): boolean {
    const help = closeHelp()
    const s = useStore.getState()
    const wasOpen = help || s.paletteOpen || s.searchOpen || s.reviewOpen
    if (s.paletteOpen) s.setPaletteOpen(false)
    if (s.searchOpen) s.setSearchOpen(false)
    if (s.reviewOpen) s.setReviewOpen(false)
    return wasOpen
}

/**
 * Is a window or dialog over the page? Then a key that acts on the page would
 * act on something out of sight. Popovers and menus do not count: they hide
 * little and close on their own.
 */
export function pageCovered(): boolean {
    const s = useStore.getState()
    return useGlossary.getState().open || s.shortcutsOpen || s.paletteOpen || s.searchOpen || s.reviewOpen || modalOpen()
}

/**
 * Is a dialog open that `closeWindows` does not close (Settings, a confirm)?
 * The shortcuts, palette, search and review are dialogs too, but they can be replaced.
 */
export function dialogOpen(): boolean {
    return modalOpen(".shortcuts-modal, .palette, .search-modal, .review-panel")
}

/**
 * Open the palette, search or review from its key, or close it if it is the
 * one showing. Opening one closes the other two: they share a z-index and
 * paint in mount order, and none hands focus to another, so two at once left
 * the typing in a hidden box and one that Escape could not close.
 */
export function toggleWindow(win: "palette" | "search" | "review"): void {
    const covered = closeHelp()
    const s = useStore.getState()
    if (win !== "palette" && s.paletteOpen) s.setPaletteOpen(false)
    if (win !== "search" && s.searchOpen) s.setSearchOpen(false)
    if (win !== "review" && s.reviewOpen) s.setReviewOpen(false)
    if (win === "palette") s.setPaletteOpen(covered || !s.paletteOpen)
    if (win === "search") s.setSearchOpen(covered || !s.searchOpen)
    if (win === "review") s.setReviewOpen(covered || !s.reviewOpen)
}
