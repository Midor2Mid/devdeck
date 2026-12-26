import { useEffect, useRef } from "react"
import { isTopLayer } from "../overlayStack"
import { useLayer } from "./usePopover"
import { useStore, type ActivityKind } from "../store"

const ICON: Record<ActivityKind, string> = {
    start: "▸",
    attention: "⚑",
    close: "×",
    pipeline: "⇥"
}

function ago(ts: number): string {
    const s = Math.round((Date.now() - ts) / 1000)
    if (s < 60) return s + "s ago"
    const m = Math.round(s / 60)
    if (m < 60) return m + "m ago"
    const h = Math.round(m / 60)
    return h + "h ago"
}

export function ActivityPanel(): JSX.Element {
    const activity = useStore((s) => s.activity)
    const close = useStore((s) => s.setActivityOpen)
    const clear = useStore((s) => s.clearActivity)
    const jumpToTerm = useStore((s) => s.jumpToTerm)

    // Esc closes it, like every modal - but only when it is the top layer. F1
    // opens the shortcuts over the drawer, and one Esc must close that alone,
    // so anything stacked above (a dialog, the palette or shortcuts, a menu)
    // takes the key first; so does an open deck popover.
    //
    // Capture phase: a focused terminal's keydown handler stops the event, so a
    // bubble listener never heard Esc in the common case. The drawer is only
    // mounted while open, so this only ever consumes an Esc that closes it -
    // and once it does, the shell must not also receive the ESC byte.
    // On the overlay stack, so a popover or dialog opened above it takes the key
    // first; the DOM check stays for the surfaces that do not register.
    const drawerRef = useRef<HTMLDivElement>(null)
    const layer = useLayer(true, drawerRef)
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== "Escape") return
            if (layer.current && !isTopLayer(layer.current)) return
            if (
                document.querySelector(
                    '[role="dialog"], .switcher-backdrop, .modal-backdrop, .ctx-menu, [data-overlay]'
                )
            )
                return
            e.preventDefault()
            e.stopPropagation()
            close(false)
        }
        window.addEventListener("keydown", onKey, true)
        return () => window.removeEventListener("keydown", onKey, true)
    }, [close])

    return (
        <div className="drawer-backdrop" onMouseDown={() => close(false)}>
            <div className="drawer" ref={drawerRef} onMouseDown={(e) => e.stopPropagation()}>
                <div className="drawer-head">
                    <span>Activity</span>
                    <div>
                        <button className="btn-min" onClick={clear} data-tip="Clear">
                            clear
                        </button>
                        <button className="btn-min" onClick={() => close(false)} aria-label="Close" data-tip="Close (Esc)">
                            ×
                        </button>
                    </div>
                </div>
                <div className="drawer-body">
                    {activity.length === 0 ? (
                        <div className="muted sidebar-empty">
                            No activity yet. Agent sessions starting, needing attention, or closing
                            will show here.
                        </div>
                    ) : (
                        activity.map((e) => (
                            <div
                                key={e.id}
                                className={"activity-row k-" + e.kind}
                                onClick={() => {
                                    jumpToTerm(e.termId)
                                    close(false)
                                }}
                            >
                                <span className="activity-icon">{ICON[e.kind]}</span>
                                <span className="activity-label">{e.label}</span>
                                <span className="activity-time">{ago(e.ts)}</span>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    )
}
