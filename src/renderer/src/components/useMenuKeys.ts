import { useEffect, type KeyboardEvent, type RefObject } from "react"

/**
 * Keyboard behaviour for a hand-built dropdown menu, matching ContextMenuLayer:
 * focus lands on the first item when it opens, ArrowUp/ArrowDown move (wrapping),
 * Home/End jump, Escape and Tab close, and focus goes back to whatever opened it.
 * Items must be focusable `[role="menuitem"]` elements (real buttons), so Enter
 * and Space activate them natively.
 *
 * For menus whose rows are richer than a context-menu label (badges, a second
 * button per row); anything plainer should just use `contextMenu()`.
 */
export function useMenuKeys(
    open: boolean,
    menuRef: RefObject<HTMLElement>,
    close: () => void
): (e: KeyboardEvent<HTMLElement>) => void {
    useEffect(() => {
        if (!open) return
        const prev = document.activeElement as HTMLElement | null
        menuRef.current?.querySelector<HTMLElement>("[role=\"menuitem\"]")?.focus()
        return () => {
            prev?.focus?.()
        }
    }, [open, menuRef])

    return (e) => {
        if (e.key === "Escape" || e.key === "Tab") {
            e.preventDefault()
            e.stopPropagation()
            close()
            return
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return
        e.preventDefault()
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=\"menuitem\"]") ?? [])
        if (!items.length) return
        const i = items.indexOf(document.activeElement as HTMLElement)
        let next = 0
        if (e.key === "End") next = items.length - 1
        else if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % items.length
        else if (e.key === "ArrowUp") next = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length
        items[next].focus()
    }
}
