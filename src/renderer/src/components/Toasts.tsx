import { useEffect, useRef, useState } from "react"
import { useStore, type AppNotification } from "../store"
import { useToasts, type ToastItem } from "../toast"

function ActionToast({ t }: { t: ToastItem }): JSX.Element {
    const dismiss = useToasts((s) => s.dismiss)
    // Held while hovered or focused: a 6s clock running out under the pointer
    // or the keyboard took the Undo away from someone about to use it.
    const [held, setHeld] = useState(false)
    const left = useRef(t.ttl ?? 6000)
    useEffect(() => {
        if (held) return
        const started = Date.now()
        const timer = setTimeout(() => dismiss(t.id), left.current)
        return () => {
            clearTimeout(timer)
            left.current = Math.max(1500, left.current - (Date.now() - started))
        }
    }, [t.id, dismiss, held])
    return (
        <div
            className="toast"
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false)
            }}
        >
            <span className="toast-text">
                {t.text}
                {t.ctrlZ && <span className="sr-only">. Press Ctrl+Z to undo.</span>}
            </span>
            {t.actionLabel && (
                <button
                    className="toast-action"
                    data-tip={t.ctrlZ ? "Undo (Ctrl+Z)" : undefined}
                    aria-keyshortcuts={t.ctrlZ ? "Control+Z" : undefined}
                    onClick={() => {
                        t.onAction?.()
                        dismiss(t.id)
                    }}
                >
                    {t.actionLabel}
                </button>
            )}
            <span className="toast-close" data-tip="Dismiss" onClick={() => dismiss(t.id)}>
                ×
            </span>
        </div>
    )
}

function Toast({ n }: { n: AppNotification }): JSX.Element {
    const dismiss = useStore((s) => s.dismissNotification)
    const jumpToTerm = useStore((s) => s.jumpToTerm)

    useEffect(() => {
        const t = setTimeout(() => dismiss(n.id), 8000)
        return () => clearTimeout(t)
    }, [n.id, dismiss])

    return (
        <div
            className="toast"
            onClick={() => {
                jumpToTerm(n.termId)
                dismiss(n.id)
            }}
        >
            <span className="toast-flag">⚑</span>
            <span className="toast-text">{n.text}</span>
            <span
                className="toast-close"
                data-tip="Dismiss"
                onClick={(e) => {
                    e.stopPropagation()
                    dismiss(n.id)
                }}
            >
                ×
            </span>
        </div>
    )
}

export function Toasts(): JSX.Element {
    const notifications = useStore((s) => s.notifications)
    const toasts = useToasts((s) => s.toasts)
    return (
        // A polite live region: a removal's "Removed snippet ... Undo" is read
        // out, where before only a sighted user knew the Undo was there.
        <div className="toasts" role="status" aria-live="polite">
            {toasts.map((t) => (
                <ActionToast key={t.id} t={t} />
            ))}
            {notifications.map((n) => (
                <Toast key={n.id} n={n} />
            ))}
        </div>
    )
}
