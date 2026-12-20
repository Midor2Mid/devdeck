import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { useContextMenu } from "../contextmenu"

/**
 * Renders the active context menu at the cursor; a backdrop dismisses it.
 * Keyboard: focus lands on the first item on open; ArrowUp/ArrowDown move
 * (wrapping), Home/End jump, Enter/Space activate, Escape closes.
 */
export function ContextMenuLayer(): JSX.Element | null {
    const { open, x, y, items, close } = useContextMenu()
    const menuRef = useRef<HTMLDivElement | null>(null)
    // The measured overflow past the window's right/bottom edge, applied before
    // paint. The estimate below assumed a 220px menu, and a menu anchored under
    // a button near the right edge with longer labels was cut off.
    const [shift, setShift] = useState({ x: 0, y: 0 })
    useLayoutEffect(() => {
        if (!open) return setShift({ x: 0, y: 0 })
        const r = menuRef.current?.getBoundingClientRect()
        if (!r) return
        // Relative to the unshifted box, so a re-measure while already shifted
        // (new items in an open menu) lands in the same place.
        setShift((prev) => ({
            x: Math.max(0, r.right + prev.x - (window.innerWidth - 4)),
            y: Math.max(0, r.bottom + prev.y - (window.innerHeight - 4))
        }))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, x, y, items])

    // On open, focus the first enabled menuitem so arrow keys work immediately
    // (fall back to the menu itself so Escape still dismisses). On close,
    // restore focus to the element that was focused when the menu opened so
    // keyboard users return to where they were after Escape/Enter.
    useEffect(() => {
        if (!open) return
        const prev = document.activeElement as HTMLElement | null
        const first = menuRef.current?.querySelector<HTMLElement>(
            "[role=\"menuitem\"]:not([aria-disabled])"
        )
        ;(first ?? menuRef.current)?.focus()
        return () => {
            prev?.focus?.()
        }
    }, [open, items])

    if (!open) return null

    // Keep the menu on-screen (rough estimate; good enough without measuring).
    const left = Math.min(x, window.innerWidth - 220)
    const top = Math.min(y, window.innerHeight - (items.length * 30 + 12))

    const enabledItems = (): HTMLElement[] =>
        Array.from(
            menuRef.current?.querySelectorAll<HTMLElement>(
                "[role=\"menuitem\"]:not([aria-disabled])"
            ) ?? []
        )

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
        if (e.key === "Escape") {
            e.preventDefault()
            e.stopPropagation()
            close()
            return
        }
        // ARIA menu pattern: Tab closes the menu rather than moving focus
        // behind the backdrop, where Escape could no longer reach it.
        if (e.key === "Tab") {
            e.preventDefault()
            close()
            return
        }
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            const active = document.activeElement as HTMLElement | null
            // Item onClick handlers invoke the action and close the menu.
            if (active?.getAttribute("role") === "menuitem") active.click()
            return
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return
        e.preventDefault()
        const els = enabledItems()
        if (els.length === 0) return
        const i = els.indexOf(document.activeElement as HTMLElement)
        let next = 0
        if (e.key === "End") next = els.length - 1
        else if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % els.length
        else if (e.key === "ArrowUp") next = i < 0 ? els.length - 1 : (i - 1 + els.length) % els.length
        els[next].focus()
    }

    return (
        <>
            <div
                className="ctx-backdrop"
                onClick={close}
                onContextMenu={(e) => {
                    e.preventDefault()
                    close()
                }}
            />
            <div
                ref={menuRef}
                className="ctx-menu"
                style={{ left: Math.max(4, left - shift.x), top: Math.max(4, top - shift.y) }}
                role="menu"
                tabIndex={-1}
                onKeyDown={onKeyDown}
            >
                {items.map((it, i) =>
                    it.separator ? (
                        <div key={i} className="ctx-sep" role="separator" />
                    ) : (
                        <div
                            key={i}
                            role="menuitem"
                            tabIndex={-1}
                            aria-disabled={it.disabled || undefined}
                            className={
                                "ctx-item" +
                                (it.danger ? " danger" : "") +
                                (it.disabled ? " disabled" : "")
                            }
                            onClick={() => {
                                if (it.disabled) return
                                it.onClick?.()
                                close()
                            }}
                            // Keep hover and focus on the same row so only one
                            // item is highlighted at a time.
                            onMouseMove={(e) => {
                                if (!it.disabled) e.currentTarget.focus()
                            }}
                        >
                            {it.label}
                        </div>
                    )
                )}
            </div>
        </>
    )
}
