import type { KeyboardEvent, RefObject } from "react"

/**
 * Arrow-key navigation for a hand-built dropdown menu, matching ContextMenuLayer:
 * ArrowUp/ArrowDown move (wrapping), Home/End jump, Tab closes (the ARIA menu
 * pattern - Tab must not walk focus out behind the menu). Items must be
 * focusable `[role="menuitem"]` elements (real buttons), so Enter and Space
 * activate them natively.
 *
 * Opening, Escape, outside presses and focus in/out are `usePopover`'s, shared
 * with every other popover; this is only the keys that are particular to a menu.
 */
export function useMenuKeys(
    menuRef: RefObject<HTMLElement>,
    close: () => void
): (e: KeyboardEvent<HTMLElement>) => void {
    return (e) => {
        if (e.key === "Tab") {
            e.preventDefault()
            e.stopPropagation()
            close()
            return
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return
        e.preventDefault()
        const items = Array.from(
            menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []
        )
        if (!items.length) return
        const i = items.indexOf(document.activeElement as HTMLElement)
        let next = 0
        if (e.key === "End") next = items.length - 1
        else if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % items.length
        else if (e.key === "ArrowUp") next = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length
        items[next].focus()
    }
}
