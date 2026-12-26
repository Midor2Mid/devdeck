/**
 * Tab-strip rules that used to be inline in store.ts (audit2 TERMINAL-1/2/16).
 * Pure, so they are tested without the store.
 */

/**
 * The tab to activate after the tab at `closedIndex` goes: the one that slid
 * into its place (its right-hand neighbour), else the one before it - what
 * browsers, VS Code and Windows Terminal do. Activating the FIRST tab, as the
 * strip did, made repeated Ctrl+Shift+W walk to the far end and start closing
 * long-lived sessions there. `remaining` is the strip with the tab removed.
 */
export function neighbourAfterClose<T>(remaining: readonly T[], closedIndex: number): T | undefined {
    if (remaining.length === 0) return undefined
    return remaining[Math.min(Math.max(0, closedIndex), remaining.length - 1)]
}

/** The trailing number of a tab name ("shell 4" -> 4), for one base label. */
function numberFor(name: string, base: string): number | null {
    if (name === base) return 1
    if (!name.startsWith(base + " ")) return null
    const rest = name.slice(base.length + 1)
    return /^\d+$/.test(rest) ? Number(rest) : null
}

/**
 * "shell 3": the base label and the next number not yet used BY THAT LABEL in
 * this project. It used to be the project's tab count, so "WSL 4" and "shell
 * 4" sat side by side and a lone "npm run dev 2" had no 1.
 */
export function nextTabName(base: string, existing: readonly string[]): string {
    let max = 0
    for (const name of existing) {
        const n = numberFor(name, base)
        if (n !== null && n > max) max = n
    }
    return `${base} ${max + 1}`
}

/** `tabs` with the tab `id` moved to `index` (clamped). Unchanged when `id` is absent. */
export function moveTabTo<T extends { id: string }>(tabs: readonly T[], id: string, index: number): T[] {
    const from = tabs.findIndex((t) => t.id === id)
    if (from === -1) return [...tabs]
    const out = tabs.filter((t) => t.id !== id)
    out.splice(Math.min(Math.max(0, index), out.length), 0, tabs[from])
    return out
}

/**
 * Where a reopened tab goes back: just right of the tab that was on its left,
 * when that tab is still open; first, when it was first; else its old index.
 */
export function reopenIndex(
    tabs: readonly { id: string }[],
    leftOf: string | null | undefined,
    oldIndex: number | undefined
): number | undefined {
    if (leftOf === null) return 0
    if (leftOf !== undefined) {
        const i = tabs.findIndex((t) => t.id === leftOf)
        if (i !== -1) return i + 1
    }
    return oldIndex !== undefined && oldIndex >= 0 ? oldIndex : undefined
}
