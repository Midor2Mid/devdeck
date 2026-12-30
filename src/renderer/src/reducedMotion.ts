import { useSyncExternalStore } from "react"

/**
 * `prefers-reduced-motion`, for the motion CSS cannot reach.
 *
 * Every CSS animation in the app already stops under the media query. Two
 * carets did not, because neither is CSS: xterm blinks its cursor from an
 * option (`cursorBlink`) and Monaco blinks its caret and eases its scroll from
 * JS (`cursorBlinking`, `smoothScrolling`). Under reduced motion they were the
 * only things left moving (ux 2027-01-05 #2). This is the one place those
 * options learn the preference, and they follow it live.
 */

const QUERY = "(prefers-reduced-motion: reduce)"

/** The slice of `window.matchMedia` this needs, so a test can hand in a fake. */
export type MatchMedia = (query: string) => {
    matches: boolean
    addEventListener(type: "change", fn: () => void): void
    removeEventListener(type: "change", fn: () => void): void
}

/** A subscribe/read pair over the media query, for `useSyncExternalStore`. */
export function reducedMotionSource(mm: MatchMedia | undefined): {
    subscribe: (fn: () => void) => () => void
    read: () => boolean
} {
    // No matchMedia (a test, or a renderer without one): nothing asked, so
    // nothing reduced - motion is the default the CSS also assumes.
    const list = mm?.(QUERY)
    return {
        subscribe: (fn) => {
            list?.addEventListener("change", fn)
            return () => list?.removeEventListener("change", fn)
        },
        read: () => !!list?.matches
    }
}

let source: ReturnType<typeof reducedMotionSource> | null = null

/** True while the OS (or an emulation) asks for reduced motion. Re-renders when it changes. */
export function useReducedMotion(): boolean {
    source ??= reducedMotionSource(typeof window !== "undefined" ? window.matchMedia?.bind(window) : undefined)
    return useSyncExternalStore(source.subscribe, source.read)
}

/**
 * Whether a terminal's cursor blinks. A held pane has no process to read a
 * keystroke, so its cursor holds still whatever the preference says.
 */
export function terminalCursorBlink(held: boolean, reduce: boolean): boolean {
    return !held && !reduce
}

/** Monaco's two JS-driven motions, off together under reduced motion. */
export function monacoMotion(reduce: boolean): { cursorBlinking: "solid" | "blink"; smoothScrolling: boolean } {
    return { cursorBlinking: reduce ? "solid" : "blink", smoothScrolling: !reduce }
}
