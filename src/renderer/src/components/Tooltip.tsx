import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { placeFloating, type Side } from "../floating"
import { onLayersChange } from "../overlayStack"
import { isNavigationKey } from "../dismiss"

/**
 * Lightweight tooltip layer. Any element with a `data-tip="…"` attribute shows
 * a styled tooltip after a short hover, or when keyboard navigation lands on it.
 * Optional `data-tip-pos="top|bottom|left|right"` (default bottom) is the
 * PREFERRED side: the tip flips to the opposite side when there is no room, and
 * is clamped to stay 8px inside the window on all four edges (`placeFloating`).
 *
 * It is portalled to <body> and sits on the top-most layer (z-index above every
 * modal, drawer, menu and popover), so nothing can paint over it. The other half
 * of that rule is that a tip only ever shows for a control you can actually see:
 *  - it shows only if the control is the top-most element at the point being
 *    asked about (the pointer, or the control's centre for keyboard focus), so a
 *    control under a modal, a drawer's scrim or a popover never gets a tip;
 *  - while visible it is re-checked every WATCH_MS, and withdrawn the moment its
 *    control is covered, moves, or leaves the DOM;
 *  - any overlay layer opening or closing withdraws it at once, as do scroll,
 *    any key (Escape included), a press, and the window losing focus;
 *  - focus shows a tip only when focus arrived by a navigation key (Tab, arrows).
 *    Programmatic focus - a modal's autofocus, focus returning to the trigger
 *    after Escape - is not the user asking what a control is; it was that path
 *    which left "More" painted beside the window it had just opened.
 *
 * "Warm" window: while a tip is visible — or within WARM_WINDOW_MS of the last
 * one hiding — a new tip shows immediately (no hover delay) and skips the
 * entrance animation (via `data-instant`), so scanning a toolbar isn't sluggish.
 */
type Pos = Side
interface TipState {
    text: string
    pos: Pos
    /** Skip the entrance animation (shown inside the warm window). */
    instant: boolean
    rect: { left: number; right: number; top: number; bottom: number }
}

const HOVER_DELAY_MS = 420
const WARM_WINDOW_MS = 500
const WATCH_MS = 120

/** Whether `el` is what is painted at (x, y): nothing sits over it there. */
function visibleAt(el: Element, x: number, y: number): boolean {
    const vx = Math.min(Math.max(x, 0), window.innerWidth - 1)
    const vy = Math.min(Math.max(y, 0), window.innerHeight - 1)
    const hit = document.elementFromPoint(vx, vy)
    return !!hit && el.contains(hit)
}

export function TooltipLayer(): JSX.Element | null {
    const [tip, setTip] = useState<TipState | null>(null)
    const [place, setPlace] = useState<{ left: number; top: number; side: Side } | null>(null)
    const tipRef = useRef<HTMLDivElement>(null)
    const elRef = useRef<Element | null>(null)
    // The point the visibility check asks about: the pointer for a hover, the
    // centre for keyboard focus.
    const probe = useRef<{ x: number; y: number } | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const visibleRef = useRef(false)
    const hiddenAt = useRef(0)

    useEffect(() => {
        // Set by a navigation keydown, cleared after the current task: focus
        // that a Tab or arrow moved arrives synchronously inside that window.
        let navKey = false
        const pointFor = (el: Element): { x: number; y: number } => {
            if (probe.current) return probe.current
            const r = el.getBoundingClientRect()
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        }
        const show = (el: Element, instant: boolean): void => {
            const text = el.getAttribute("data-tip")
            if (!text || !el.isConnected) return
            const p = pointFor(el)
            if (!visibleAt(el, p.x, p.y)) return
            const pos = (el.getAttribute("data-tip-pos") as Pos) || "bottom"
            const r = el.getBoundingClientRect()
            visibleRef.current = true
            setPlace(null)
            setTip({
                text,
                pos,
                instant,
                rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
            })
        }
        const hideTip = (): void => {
            if (visibleRef.current) {
                visibleRef.current = false
                hiddenAt.current = Date.now()
            }
            setTip(null)
        }
        // Show a tip for `el`: instantly while warm (a tip is visible, or one
        // hid < WARM_WINDOW_MS ago), otherwise after the usual hover delay.
        const schedule = (el: Element): void => {
            clearTimeout(timer.current)
            if (visibleRef.current || Date.now() - hiddenAt.current < WARM_WINDOW_MS) {
                show(el, true)
            } else {
                timer.current = setTimeout(() => show(el, false), HOVER_DELAY_MS)
            }
        }
        // Shared enter/leave logic for both the hover (mouseover/mouseout) and
        // keyboard-focus (focusin/focusout) paths.
        const enter = (target: EventTarget | null): void => {
            const el = (target as Element)?.closest?.("[data-tip]")
            if (!el || el === elRef.current) return
            elRef.current = el
            schedule(el)
        }
        const leave = (target: EventTarget | null, related: EventTarget | null): void => {
            const el = (target as Element)?.closest?.("[data-tip]")
            if (!el) return
            const to = related as Node | null
            if (to && el.contains(to)) return
            if (el === elRef.current) {
                elRef.current = null
                clearTimeout(timer.current)
                hideTip()
            }
        }
        const onOver = (e: MouseEvent): void => {
            probe.current = { x: e.clientX, y: e.clientY }
            enter(e.target)
        }
        const onOut = (e: MouseEvent): void => leave(e.target, e.relatedTarget)
        const onFocusIn = (e: FocusEvent): void => {
            if (!navKey) return
            const el = (e.target as Element)?.closest?.("[data-tip]")
            if (!el) return
            probe.current = null
            enter(el)
        }
        const onFocusOut = (e: FocusEvent): void => leave(e.target, e.relatedTarget)
        // Full dismiss (scroll / click / typing / layers / blur). Tabbing still
        // shows the next tip: keydown hides first, then the focus change fires
        // focusin which re-shows — inside the warm window, so it appears instantly.
        const hide = (): void => {
            clearTimeout(timer.current)
            elRef.current = null
            hideTip()
        }
        const onKeyDown = (e: KeyboardEvent): void => {
            hide()
            if (isNavigationKey(e.key)) {
                navKey = true
                setTimeout(() => {
                    navKey = false
                }, 0)
            }
        }
        // Pressing an INERT control is the one press that must not dismiss its
        // tip. `aria-disabled` (not `disabled`) keeps such a control hoverable
        // precisely so its reason can be read - and this handler used to hide
        // that reason on mousedown, in capture, before the guarded click even
        // ran. So a stranger who hovered a dead view key, waited out the 420ms,
        // read "Terminal - open a project to use the views" and then did the
        // natural next thing had the explanation withdrawn by the same gesture
        // that produced the silent no-op. Nothing will change on screen from
        // this press, so nothing about the frame should change: the tip stays,
        // and if the press came before the hover delay elapsed it is shown now,
        // which is the only moment it is certainly wanted.
        const onMouseDown = (e: MouseEvent): void => {
            const el = (e.target as Element)?.closest?.('[data-tip][aria-disabled="true"]')
            if (!el) {
                hide()
                return
            }
            clearTimeout(timer.current)
            elRef.current = el
            probe.current = { x: e.clientX, y: e.clientY }
            show(el, true)
        }
        // While a tip is up, withdraw it the moment its control is covered (a
        // modal or drawer opened over it), moves, or is unmounted.
        const watch = setInterval(() => {
            const el = elRef.current
            if (!visibleRef.current) return
            if (!el || !el.isConnected) return hide()
            const p = pointFor(el)
            if (!visibleAt(el, p.x, p.y)) hide()
        }, WATCH_MS)
        const offLayers = onLayersChange(hide)
        document.addEventListener("mouseover", onOver)
        document.addEventListener("mouseout", onOut)
        window.addEventListener("focusin", onFocusIn)
        window.addEventListener("focusout", onFocusOut)
        window.addEventListener("scroll", hide, true)
        window.addEventListener("mousedown", onMouseDown, true)
        window.addEventListener("keydown", onKeyDown, true)
        window.addEventListener("blur", hide)
        window.addEventListener("resize", hide)
        return () => {
            document.removeEventListener("mouseover", onOver)
            document.removeEventListener("mouseout", onOut)
            window.removeEventListener("focusin", onFocusIn)
            window.removeEventListener("focusout", onFocusOut)
            window.removeEventListener("scroll", hide, true)
            window.removeEventListener("mousedown", onMouseDown, true)
            window.removeEventListener("keydown", onKeyDown, true)
            window.removeEventListener("blur", hide)
            window.removeEventListener("resize", hide)
            clearInterval(watch)
            offLayers()
            clearTimeout(timer.current)
        }
    }, [])

    // Measure the rendered tip (laid out at 0,0 so its width is never squeezed
    // by a nearby window edge - that is what wrapped "→ Agent" one word per
    // line), then place it before paint.
    useLayoutEffect(() => {
        if (!tip) return
        const el = tipRef.current
        if (!el) return
        const b = el.getBoundingClientRect()
        setPlace(
            placeFloating(
                tip.rect,
                { width: b.width, height: b.height },
                { width: window.innerWidth, height: window.innerHeight },
                { side: tip.pos, align: "center", gap: 8, edge: 8 }
            )
        )
    }, [tip])

    if (!tip) return null
    return createPortal(
        <div
            ref={tipRef}
            className={"tip tip-" + (place?.side ?? tip.pos)}
            style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
            role="tooltip"
            data-instant={tip.instant || undefined}
        >
            {tip.text}
        </div>,
        document.body
    )
}
