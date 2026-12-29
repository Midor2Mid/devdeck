import { undoToast } from "./toast"

/**
 * Removal with an Undo, for Settings lists that hold typed work (snippets,
 * pipelines and their steps, startup commands, SSH hosts, MCP servers).
 *
 * Each `x` used to splice on one click with nothing to take it back - a
 * pipeline's three prompts and gate gone on a mis-click beside `run`. The Tasks
 * board's delete already shows the house answer: act at once, then offer Undo
 * in a toast, rather than a blocking confirm on every remove.
 */

/** `list` without item `i`, and the item that was taken. Pure. */
export function removeAt<T>(list: readonly T[], i: number): { next: T[]; removed: T | undefined } {
    return { next: list.filter((_, idx) => idx !== i), removed: list[i] }
}

/**
 * Put `item` back at index `i` of the list as it is NOW - the user may have
 * edited, added or removed other rows since, so the index is clamped rather
 * than trusted. Pure.
 */
export function reinsertAt<T>(list: readonly T[], item: T, i: number): T[] {
    const at = Math.max(0, Math.min(i, list.length))
    return [...list.slice(0, at), item, ...list.slice(at)]
}

/**
 * Remove item `i` of `current` through `update` and offer Undo. `update`
 * receives a function of the list as it is when applied (a functional setState
 * or a zustand getState), so an Undo clicked after other edits restores into
 * those edits instead of over them. The item is taken from `current` up front
 * and removed by identity: a React updater runs later, not inside this call.
 */
export function removeWithUndo<T>(
    current: readonly T[],
    update: (fn: (list: T[]) => T[]) => void,
    i: number,
    label: string
): void {
    const item = removeAt(current, i).removed
    if (item === undefined) return
    update((list) => list.filter((x) => x !== item))
    undoToast(`Removed ${label}`, () => update((list) => (list.includes(item) ? list : reinsertAt(list, item, i))))
}

/** `removeWithUndo` over a store list: `get` reads it as it is now, `set` writes it. */
export function removeFromStore<T>(get: () => T[], set: (list: T[]) => void, i: number, label: string): void {
    removeWithUndo<T>(get(), (fn) => set(fn(get())), i, label)
}

/** A row's name for the toast: quoted when it has one, the kind otherwise. */
export function removedLabel(kind: string, name: string | undefined): string {
    const n = (name ?? "").trim()
    if (!n) return kind
    return `${kind} "${n.length > 40 ? n.slice(0, 40) + "…" : n}"`
}
