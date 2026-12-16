/**
 * Browser-panel shortcuts pressed while focus is inside the <webview>. Keys
 * typed into a guest page go to the guest's webContents, never the renderer's
 * window listeners, so main intercepts these two in `before-input-event` and
 * forwards them. Every other key is left alone: the page owns its keyboard.
 */

/** What the host renderer should do for an intercepted key. */
export type BrowserKey = "focus-address" | "hard-reload"

/** The subset of Electron's `Input` this matcher reads. */
export interface KeyInput {
    type: string
    key: string
    control: boolean
    shift: boolean
    alt: boolean
    meta: boolean
}

/**
 * Ctrl+L → "focus-address", Ctrl+Shift+R → "hard-reload", on keyDown only and
 * with no other modifier held (Ctrl+Alt+L is AltGr on many layouts, and a page
 * may bind it). Anything else → null.
 */
export function matchBrowserKey(input: KeyInput): BrowserKey | null {
    if (!input || input.type !== "keyDown" || !input.control || input.alt || input.meta) return null
    const key = typeof input.key === "string" ? input.key.toLowerCase() : ""
    if (key === "l" && !input.shift) return "focus-address"
    if (key === "r" && input.shift) return "hard-reload"
    return null
}
