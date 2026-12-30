import { useEffect, useRef, useState, type FocusEvent } from "react"
import { useStore, type AppNotification } from "../store"
import { nextToastHold, toastHeld, toastRemaining, useToasts, type ToastHold, type ToastItem } from "../toast"
import { Icon } from "./Icon"

/**
 * A toast's self-dismiss clock, held while the toast is hovered or holds focus:
 * a clock running out under the pointer or the keyboard took the Undo - or the
 * "needs you" jump - away from someone about to use it. Returns the handlers
 * the toast's root spreads.
 */
function useToastClock(ttl: number, onExpire: () => void) {
    const [hold, setHold] = useState<ToastHold>({ hovered: false, focused: false })
    const held = toastHeld(hold)
    const left = useRef(ttl)
    const expire = useRef(onExpire)
    expire.current = onExpire
    useEffect(() => {
        if (held) return
        const started = Date.now()
        const timer = setTimeout(() => expire.current(), left.current)
        return () => {
            clearTimeout(timer)
            left.current = toastRemaining(left.current, Date.now() - started)
        }
    }, [held])
    return {
        onMouseEnter: () => setHold((h) => nextToastHold(h, "enter")),
        onMouseLeave: () => setHold((h) => nextToastHold(h, "leave")),
        onFocus: () => setHold((h) => nextToastHold(h, "focus")),
        onBlur: (e: FocusEvent<HTMLDivElement>) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHold((h) => nextToastHold(h, "blur"))
        }
    }
}

/** A real button, so a keyboard or screen-reader user can dismiss a toast too. */
function CloseButton({ onClick }: { onClick: () => void }): JSX.Element {
    return (
        <button type="button" className="toast-close" aria-label="Dismiss" data-tip="Dismiss" onClick={onClick}>
            <Icon name="close" size={12} />
        </button>
    )
}

function ActionToast({ t }: { t: ToastItem }): JSX.Element {
    const dismiss = useToasts((s) => s.dismiss)
    const clock = useToastClock(t.ttl ?? 6000, () => dismiss(t.id))
    return (
        <div className={"toast" + (t.ctrlZ ? " toast-undo" : "")} {...clock}>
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
            <CloseButton onClick={() => dismiss(t.id)} />
        </div>
    )
}

/**
 * "fakeb 2 needs you". The sentence itself is the way to the session, as a
 * button: it was a clickable div, so the one toast that says an agent is
 * blocked could not be answered without a mouse.
 */
function Toast({ n }: { n: AppNotification }): JSX.Element {
    const dismiss = useStore((s) => s.dismissNotification)
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    const clock = useToastClock(8000, () => dismiss(n.id))

    return (
        <div className="toast" {...clock}>
            <span className="toast-flag" aria-hidden="true">
                <Icon name="flag" size={12} />
            </span>
            <button
                type="button"
                className="toast-text toast-link"
                onClick={() => {
                    jumpToTerm(n.termId)
                    dismiss(n.id)
                }}
            >
                {n.text}
            </button>
            <CloseButton onClick={() => dismiss(n.id)} />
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
