import { create } from "zustand"

// Transient toasts, decoupled from the main store (like confirm.ts). Supports an
// optional action button - used for "X deleted · Undo" on reversible deletes, so
// destructive actions don't need a blocking confirm dialog.

export interface ToastItem {
    id: string
    text: string
    actionLabel?: string
    onAction?: () => void
    /**
     * Toasts that say the same kind of thing share a key, and a new one
     * REPLACES the old rather than stacking under it. First run piled up one
     * "No project is open, so …" per refused view key, each with its own
     * accent `Open folder…` (ux 2026-12-30 #5); one fact gets one toast.
     */
    key?: string
    /** How long it stays, in ms, while not hovered or focused. Default 6000. */
    ttl?: number
    /**
     * Its action answers Ctrl+Z (`runLatestUndo`). Only Settings removals set
     * it: the toast sits outside Settings' focus trap, so without a key the
     * Undo was mouse-only there (review 0.27 design #1).
     */
    ctrlZ?: boolean
}

/**
 * What is left on a held toast's clock once it is released. Never under 1.5 s:
 * moving the pointer off a toast must not make it vanish under the eye. Pure.
 */
export function toastRemaining(left: number, elapsed: number): number {
    return Math.max(1500, left - elapsed)
}

/** Why a toast's clock is held: the pointer is over it, focus is inside it. */
export interface ToastHold {
    hovered: boolean
    focused: boolean
}

/**
 * The hold after one pointer or focus event. Kept as two facts, not one flag:
 * with one flag, moving the pointer off a toast whose Undo still had focus
 * restarted the clock under the keyboard user. Pure.
 */
export function nextToastHold(h: ToastHold, ev: "enter" | "leave" | "focus" | "blur"): ToastHold {
    const next =
        ev === "enter" || ev === "leave"
            ? { hovered: ev === "enter", focused: h.focused }
            : { hovered: h.hovered, focused: ev === "focus" }
    return next.hovered === h.hovered && next.focused === h.focused ? h : next
}

/** Whether the clock stops: while either holds. */
export function toastHeld(h: ToastHold): boolean {
    return h.hovered || h.focused
}

interface ToastState {
    toasts: ToastItem[]
    push: (t: Omit<ToastItem, "id">) => string
    dismiss: (id: string) => void
}

export const useToasts = create<ToastState>((set) => ({
    toasts: [],
    push: (t) => {
        const id = crypto.randomUUID()
        set((s) => ({
            toasts: [...(t.key ? s.toasts.filter((x) => x.key !== t.key) : s.toasts), { ...t, id }]
        }))
        return id
    },
    dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}))

/** Show a plain transient toast. */
export function toast(text: string): void {
    useToasts.getState().push({ text })
}

/** Show a toast with an Undo action; `onUndo` runs if the user clicks Undo. Returns its id. */
export function undoToast(text: string, onUndo: () => void, opts: { ttl?: number; ctrlZ?: boolean } = {}): string {
    return useToasts.getState().push({ text, actionLabel: "Undo", onAction: onUndo, ...opts })
}

/**
 * Run the newest Ctrl+Z-able toast's action and dismiss it, as its Undo button
 * would. False when there is none, so the caller lets the key through.
 */
export function runLatestUndo(): boolean {
    const t = [...useToasts.getState().toasts].reverse().find((x) => x.ctrlZ && x.onAction)
    if (!t) return false
    useToasts.getState().dismiss(t.id)
    t.onAction?.()
    return true
}
