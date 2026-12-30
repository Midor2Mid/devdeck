import { useEffect, useRef } from "react"
import { useLayer, useLayerEscape } from "./usePopover"
import { isTopLayer, layerBelow } from "../overlayStack"
import { keepTabInside } from "../tabTrap"
import { useConfirm, enterAnswer, focusCancel } from "../confirm"

// Renders the active confirmation request (if any). Mount once in App.
export function ConfirmDialog(): JSX.Element | null {
    const current = useConfirm((s) => s.current)
    const answer = useConfirm((s) => s.answer)
    const layerRef = useRef<HTMLDivElement>(null)
    const layer = useLayer(!!current, layerRef)
    useLayerEscape(layer, !!current, () => answer(false))

    // Focus goes back to whatever asked: the Diff window's discard button, a
    // tab's close. Without this it fell to <body>, where no Escape reaches the
    // window underneath. The opener is read while rendering a new request -
    // `autoFocus` moves focus into the dialog during commit, before any effect
    // could see where it was. If the opener is gone or disabled by then, focus
    // goes to the window underneath instead.
    const opener = useRef<{ req: unknown; el: HTMLElement | null }>({ req: null, el: null })
    if (current && opener.current.req !== current) {
        opener.current = { req: current, el: document.activeElement as HTMLElement | null }
    }
    useEffect(() => {
        if (!current) return
        const el = opener.current.el
        const below = layerBelow(layer.current ?? 0)
        return () => {
            if (el?.isConnected) el.focus()
            if (document.activeElement !== el && below instanceof HTMLElement) below.focus()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current])

    useEffect(() => {
        if (!current) return
        const h = (e: KeyboardEvent): void => {
            // Not while something is open on top of the question.
            if (e.key === "Enter" && isTopLayer(layer.current ?? 0) && enterAnswer(current)) answer(true)
        }
        window.addEventListener("keydown", h)
        return () => window.removeEventListener("keydown", h)
    }, [current, answer, layer])

    if (!current) return null

    return (
        <div className="switcher-backdrop" onMouseDown={() => answer(false)}>
            <div
                ref={layerRef}
                role="dialog"
                aria-modal="true"
                className="confirm-dialog"
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => keepTabInside(e.currentTarget, e)}
            >
                {current.title && <div className="confirm-title">{current.title}</div>}
                <div className="confirm-message">{current.message}</div>
                <div className="confirm-actions">
                    <button autoFocus={focusCancel(current)} onClick={() => answer(false)}>
                        {current.cancelLabel ?? "Cancel"}
                    </button>
                    {current.altLabel && (
                        <button className="confirm-alt" onClick={() => answer("alt")}>
                            {current.altLabel}
                        </button>
                    )}
                    <button
                        className={current.danger ? "danger-btn" : "accent"}
                        autoFocus={!focusCancel(current)}
                        onClick={() => answer(true)}
                    >
                        {current.confirmLabel ?? "Confirm"}
                    </button>
                </div>
            </div>
        </div>
    )
}
