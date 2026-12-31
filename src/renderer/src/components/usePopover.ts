import { useEffect, useRef, type RefObject } from "react"
import { closeLayer, isTopLayer, layersAbove, onLayersChange, openLayer } from "../overlayStack"
import { outsidePress, shouldRestoreFocus } from "../dismiss"

/**
 * Register a modal, dialog or drawer on the overlay stack while it is mounted
 * (and `open`). It keeps its own Escape and backdrop handling; registering is
 * what makes a popover underneath it stand down, and what withdraws a tip.
 * Returns a ref holding the layer id (0 while closed).
 */
export function useLayer(open: boolean, ref: RefObject<HTMLElement | null>): RefObject<number> {
    const id = useRef(0)
    useEffect(() => {
        if (!open) return
        id.current = openLayer(() => ref.current)
        return () => {
            closeLayer(id.current)
            id.current = 0
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])
    return id
}

/**
 * Close a `useLayer` surface on Escape, but only while it is the top layer.
 *
 * Capture phase, like `usePopover`: focus may still be in a window or terminal
 * underneath, which would otherwise answer the key first. The event stops here
 * because closing this layer makes the one below it the top before the next
 * listener runs, and one Escape would then close both. An Escape somebody
 * already took (App's Ctrl+Shift+K walk) is left alone.
 */
export function useLayerEscape(layer: RefObject<number>, open: boolean, onClose: () => void): void {
    const closeRef = useRef(onClose)
    closeRef.current = onClose
    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== "Escape" || e.defaultPrevented || !isTopLayer(layer.current ?? 0)) return
            e.preventDefault()
            e.stopImmediatePropagation()
            closeRef.current()
        }
        window.addEventListener("keydown", onKey, true)
        return () => window.removeEventListener("keydown", onKey, true)
    }, [open, layer])
}

/**
 * Stop the rest of the current press (its mousedown and click) from reaching
 * anything. Installed outside the popover's effect on purpose: closing the
 * popover runs that effect's cleanup before the mousedown is even dispatched,
 * so listeners owned by it would already be gone.
 */
function swallowRestOfPress(): void {
    const stop = (e: Event): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (e.type === "click") done()
    }
    const done = (): void => {
        window.removeEventListener("mousedown", stop, true)
        window.removeEventListener("click", stop, true)
        clearTimeout(timer)
    }
    const timer = setTimeout(done, 800)
    window.addEventListener("mousedown", stop, true)
    window.addEventListener("click", stop, true)
}

/** A bare scrim: a press on it aims at nothing (see `outsidePress`). */
const SCRIM = ".drawer-backdrop, .modal-backdrop, .switcher-backdrop"
const FOCUSABLE =
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * The one dismiss behaviour for every popover and menu.
 *
 * While `open`:
 *  - it is a layer on the overlay stack, so only the top layer answers Escape
 *    and outside presses, and the tooltip layer withdraws any visible tip;
 *  - Escape closes it, from a capture listener on the window, so a focused
 *    terminal (whose keydown handler stops the event) cannot keep it open, and
 *    the shell never also receives the ESC byte;
 *  - a press outside it (and outside its trigger) closes it WITHOUT being
 *    swallowed - there is no invisible backdrop; the press goes on to whatever
 *    it landed on;
 *  - the window losing focus (another app, the Browser view's page) closes it;
 *  - focus moves INTO it as soon as it is `ready` (measured and visible - a
 *    `visibility: hidden` element cannot take focus, which is why the launch
 *    popover used to ignore Escape after a mouse open);
 *  - on close, focus goes back to whatever had it before, unless the user has
 *    already put it somewhere else.
 *
 * `initialFocus` is "self" (the popover itself, for one whose keys act on the
 * whole surface), or a selector tried first inside the popover; then the first
 * enabled `[role=menuitem]`, then the first focusable, then the popover itself
 * (give it `tabIndex={-1}`).
 */
export function usePopover({
    open,
    onClose,
    popoverRef,
    anchorRef,
    ready = true,
    initialFocus,
    closeWhenCovered = false
}: {
    open: boolean
    onClose: () => void
    popoverRef: RefObject<HTMLElement | null>
    anchorRef?: RefObject<HTMLElement | null>
    /** False while the popover is still hidden for measuring. */
    ready?: boolean
    initialFocus?: string
    /**
     * Close when another layer opens above this one. For menus: a chord that
     * opens a window (Ctrl+K, F1) does not press outside the menu, so nothing
     * else dismisses it. Focus is then left to the new window, not returned.
     */
    closeWhenCovered?: boolean
}): void {
    const closeRef = useRef(onClose)
    closeRef.current = onClose
    const prevFocus = useRef<HTMLElement | null>(null)

    useEffect(() => {
        if (!open) return
        prevFocus.current = document.activeElement as HTMLElement | null
        const id = openLayer(() => popoverRef.current)
        const inside = (t: EventTarget | null): boolean =>
            t instanceof Node && !!popoverRef.current?.contains(t)

        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== "Escape" || !isTopLayer(id)) return
            e.preventDefault()
            e.stopPropagation()
            closeRef.current()
        }
        const onPointerDown = (e: PointerEvent): void => {
            if (!isTopLayer(id)) return
            const t = e.target
            const act = outsidePress({
                inPopover: inside(t),
                onAnchor: t instanceof Node && !!anchorRef?.current?.contains(t),
                onScrim: t instanceof Element && t.matches(SCRIM)
            })
            if (act === "ignore") return
            if (act === "close-swallow") swallowRestOfPress()
            closeRef.current()
        }
        const onBlur = (): void => {
            if (isTopLayer(id)) closeRef.current()
        }
        let covered = false
        const offLayers = closeWhenCovered
            ? onLayersChange(() => {
                  if (covered || layersAbove(id) === 0) return
                  covered = true
                  closeRef.current()
              })
            : () => undefined
        window.addEventListener("keydown", onKey, true)
        window.addEventListener("pointerdown", onPointerDown, true)
        window.addEventListener("blur", onBlur)
        return () => {
            window.removeEventListener("keydown", onKey, true)
            window.removeEventListener("pointerdown", onPointerDown, true)
            window.removeEventListener("blur", onBlur)
            offLayers()
            closeLayer(id)
            // The window that covered it owns focus now, even if it has not
            // taken it yet (a modal may focus itself a frame later).
            if (covered) return
            const active = document.activeElement
            const restore = shouldRestoreFocus({
                // The popover may already be detached here; a detached focused
                // element reads as <body>, which is covered below.
                activeInPopover: inside(active),
                activeIsBody: !active || active === document.body
            })
            const prev = prevFocus.current
            if (restore) {
                const target = prev?.isConnected ? prev : anchorRef?.current
                target?.focus?.()
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    // Focus in once it can be focused - and again if the focused row is
    // replaced while the popover is open (the Scripts list renders a
    // placeholder, then the project's scripts, and focus fell to <body> with
    // the placeholder, out of Escape's and the arrows' reach).
    useEffect(() => {
        if (!open || !ready) return
        const el = popoverRef.current
        if (!el) return
        const focusIn = (): void => {
            if (el.contains(document.activeElement)) return
            if (initialFocus === "self") return el.focus()
            const first =
                (initialFocus ? el.querySelector<HTMLElement>(initialFocus) : null) ??
                el.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"]):not([disabled])') ??
                el.querySelector<HTMLElement>(FOCUSABLE)
            ;(first ?? el).focus()
        }
        focusIn()
        const mo = new MutationObserver(() => {
            const active = document.activeElement
            if (!active || active === document.body) focusIn()
        })
        mo.observe(el, { childList: true, subtree: true })
        return () => mo.disconnect()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, ready])
}
