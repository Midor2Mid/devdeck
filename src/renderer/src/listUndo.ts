import { toast, undoToast } from "./toast"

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

/** How long a removal's Undo stays: longer than a fact toast, it holds work. */
export const REMOVAL_UNDO_MS = 10000

/**
 * Remove item `i` of `current` through `update` and offer Undo. `update`
 * receives a function of the list as it is when applied (a functional setState
 * or a zustand getState), so an Undo clicked after other edits restores into
 * those edits instead of over them. The item is taken from `current` up front
 * and removed by identity: a React updater runs later, not inside this call.
 *
 * `update` returns `false` when it could not apply - the list the item came
 * from is gone (a pipeline deleted under its step, an MCP list for another
 * project). Undo then says so in a toast (`gone` names the reason) instead of
 * a silent no-op the user would read as restored. Returns the toast's id, so a
 * caller whose list can stop being reachable can dismiss it.
 */
export function removeWithUndo<T>(
    current: readonly T[],
    update: (fn: (list: T[]) => T[]) => boolean | void,
    i: number,
    label: string,
    gone = "it has nowhere to go back to"
): string | undefined {
    const item = removeAt(current, i).removed
    if (item === undefined) return undefined
    update((list) => list.filter((x) => x !== item))
    return undoToast(
        `Removed ${label}`,
        () => {
            const applied = update((list) => (list.includes(item) ? list : reinsertAt(list, item, i)))
            if (applied === false) toast(`Can't undo: ${gone}`)
        },
        { ttl: REMOVAL_UNDO_MS, ctrlZ: true }
    )
}

/**
 * Wrap `update` so it applies only while `scope()` still reads what it read
 * when wrapped, returning `false` otherwise. For a list that is reloaded under
 * the user (McpSection's servers follow the active project's path).
 */
export function scopedUpdate<T>(
    scope: () => unknown,
    update: (fn: (list: T[]) => T[]) => void
): (fn: (list: T[]) => T[]) => boolean {
    const at = scope()
    return (fn) => {
        if (scope() !== at) return false
        update(fn)
        return true
    }
}

/** `removeWithUndo` over a store list: `get` reads it as it is now, `set` writes it. */
export function removeFromStore<T>(get: () => T[], set: (list: T[]) => void, i: number, label: string): void {
    removeWithUndo<T>(get(), (fn) => set(fn(get())), i, label)
}

/**
 * Remove step `si` of the parent whose id is `parentId` (a pipeline's steps),
 * with Undo. Keyed by id, not index: an Undo clicked after the parents were
 * reordered lands in the one the step came from. If that parent has been
 * removed since, Undo restores nothing and says "the pipeline was removed" -
 * it used to dismiss as if it had worked.
 */
export function removeStepWithUndo<T, P extends { id: string; steps: T[] }>(
    get: () => P[],
    set: (list: P[]) => void,
    parentId: string,
    si: number,
    label: string
): string | undefined {
    const parent = get().find((p) => p.id === parentId)
    if (!parent) return undefined
    return removeWithUndo<T>(
        parent.steps,
        (fn) => {
            const now = get()
            if (!now.some((p) => p.id === parentId)) return false
            set(now.map((p) => (p.id === parentId ? { ...p, steps: fn(p.steps) } : p)))
            return true
        },
        si,
        label,
        "the pipeline was removed"
    )
}

/** A row's name for the toast: quoted when it has one, the kind otherwise. */
export function removedLabel(kind: string, name: string | undefined): string {
    const n = (name ?? "").trim()
    if (!n) return kind
    return `${kind} "${n.length > 40 ? n.slice(0, 40) + "…" : n}"`
}

/** Input types that take no typing, so Ctrl+Z on them has no text to undo. */
const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"])

/**
 * Whether Ctrl+Z on `target` should reach the removal Undo rather than the
 * field's own text undo: plain Ctrl+Z (no Shift/Alt), and not in a place where
 * the user is typing. Pure, for the Settings key handler.
 */
export function ctrlZReachesUndo(
    e: { key: string; ctrlKey: boolean; metaKey?: boolean; shiftKey: boolean; altKey: boolean },
    target: { tagName?: string; isContentEditable?: boolean; type?: string } | null
): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return false
    if (!target) return true
    if (target.isContentEditable) return false
    const tag = (target.tagName ?? "").toUpperCase()
    if (tag === "TEXTAREA") return false
    if (tag === "INPUT") return NON_TEXT_INPUTS.has((target.type ?? "text").toLowerCase())
    return true
}
