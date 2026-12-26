import { useLayoutEffect, useState, type RefObject } from "react"
import { horizontalShift } from "../viewportClamp"

/**
 * Keep an absolutely-positioned popover inside the window horizontally.
 * Returns the `translateX` to apply. Re-measured when the popover's own size
 * changes (lists that load after it opens) and when the window resizes.
 */
export function useViewportClamp(ref: RefObject<HTMLElement | null>): number {
    const [dx, setDx] = useState(0)
    useLayoutEffect(() => {
        const el = ref.current
        if (!el) return
        const measure = (): void => {
            const r = el.getBoundingClientRect()
            // The rect includes the shift already applied; take it back out so
            // a re-measure lands in the same place instead of drifting.
            setDx((prev) => horizontalShift(r.left - prev, r.right - prev, window.innerWidth))
        }
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(el)
        window.addEventListener("resize", measure)
        return () => {
            ro.disconnect()
            window.removeEventListener("resize", measure)
        }
    }, [ref])
    return dx
}
