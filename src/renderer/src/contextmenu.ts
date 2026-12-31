import { create } from "zustand"

// A reusable right-click context menu, decoupled from the main store (like
// confirm.ts). Call `contextMenu(event, items)` from any onContextMenu handler;
// <ContextMenuLayer/> (mounted once in App) renders it at the cursor.

export interface MenuItem {
    label?: string
    onClick?: () => void
    danger?: boolean
    disabled?: boolean
    /** Render a divider instead of an item. */
    separator?: boolean
}

interface MenuState {
    open: boolean
    x: number
    y: number
    items: MenuItem[]
    /**
     * Opened while a modal or the palette was up (a palette row's right-click):
     * it belongs to that window and paints above it. Any other menu drops
     * under a scrim (styles.css `.ctx-menu:not(.in-window)`).
     */
    inWindow: boolean
    show: (x: number, y: number, items: MenuItem[]) => void
    close: () => void
}

/** The same windows `.toasts` steps under (styles.css): a modal, the palette, a crashed modal. */
function windowOpen(): boolean {
    return typeof document !== "undefined" && !!document.querySelector(".modal-backdrop, .switcher-backdrop, .region-crash.overlay")
}

export const useContextMenu = create<MenuState>((set) => ({
    open: false,
    x: 0,
    y: 0,
    items: [],
    inWindow: false,
    show: (x, y, items) => set({ open: true, x, y, items, inWindow: windowOpen() }),
    close: () => set({ open: false, items: [] })
}))

/** Open a context menu at the event's cursor with the given items. */
export function contextMenu(
    e: { preventDefault: () => void; stopPropagation: () => void; clientX: number; clientY: number },
    items: MenuItem[]
): void {
    e.preventDefault()
    e.stopPropagation()
    useContextMenu.getState().show(e.clientX, e.clientY, items)
}
