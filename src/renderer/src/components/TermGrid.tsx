import { useEffect, useRef, useState, type ReactNode } from "react"
import { gridColumns, lastCardSpan } from "../gridLayout"

/**
 * The terminal grid's container. It measures its own width so the last card
 * can span the cells the last row would leave empty (`--last-span`, read by
 * `.term-grid > .grid-card:last-child`).
 */
export function TermGrid({ count, children }: { count: number; children: ReactNode }): JSX.Element {
    const ref = useRef<HTMLDivElement>(null)
    const [cols, setCols] = useState(1)
    useEffect(() => {
        const el = ref.current
        if (!el) return
        const measure = (): void => setCols(gridColumns(el.clientWidth))
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(el)
        return () => ro.disconnect()
    }, [])
    const span = lastCardSpan(count, cols)
    return (
        <div ref={ref} className="term-grid" style={{ "--last-span": span } as React.CSSProperties}>
            {children}
        </div>
    )
}
