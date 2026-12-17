import { create } from "zustand"

// A tiny promise-based confirmation system, decoupled from the main store.
// Call `confirm({ message })` anywhere and await a boolean; <ConfirmDialog/>
// (mounted once in App) renders the prompt. Keeps destructive actions safe
// without per-component modal boilerplate.

export interface ConfirmOptions {
    title?: string
    message: string
    confirmLabel?: string
    cancelLabel?: string
    danger?: boolean
    /**
     * An opt-in that must never be given by default: Enter does not confirm and
     * focus starts on Cancel, exactly as for `danger`, but the confirm button
     * keeps the accent rather than the danger red. For a dialog that can open
     * on its own (a Board auto-start, a pipeline step) while the user is typing
     * into a terminal, where the next reflexive Enter or Space would otherwise
     * answer it (security review S2, round 4).
     */
    deliberate?: boolean
}

interface ConfirmRequest extends ConfirmOptions {
    resolve: (ok: boolean) => void
}

interface ConfirmState {
    current: ConfirmRequest | null
    ask: (opts: ConfirmOptions) => Promise<boolean>
    answer: (ok: boolean) => void
}

export const useConfirm = create<ConfirmState>((set, get) => ({
    current: null,
    ask: (opts) =>
        new Promise<boolean>((resolve) => {
            // A second ask displaces the first. Resolve the displaced request as
            // cancelled rather than dropping its resolver: a promise that never
            // settles leaves its awaiter suspended forever, so a caller that took
            // a lock before awaiting can permanently brick whatever it guards.
            const prev = get().current
            if (prev) prev.resolve(false)
            set({ current: { ...opts, resolve } })
        }),
    answer: (ok) => {
        const cur = get().current
        if (cur) cur.resolve(ok)
        set({ current: null })
    }
}))

/** Await a yes/no confirmation. Resolves true if confirmed. */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
    return useConfirm.getState().ask(opts)
}

/**
 * What a bare Enter means while a confirmation is open: `true` to confirm, or
 * `null` to leave it to whichever button has focus. A destructive prompt never
 * confirms on Enter - its focus starts on Cancel - so a reflexive keypress
 * cannot delete a worktree, a project or a tab of panes.
 */
export function enterAnswer(opts: Pick<ConfirmOptions, "danger" | "deliberate">): true | null {
    return opts.danger || opts.deliberate ? null : true
}

/** Whether focus starts on Cancel: a destructive or deliberate prompt never defaults to yes. */
export function focusCancel(opts: Pick<ConfirmOptions, "danger" | "deliberate">): boolean {
    return !!(opts.danger || opts.deliberate)
}
