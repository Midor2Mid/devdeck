/**
 * The stack of open floating layers: modals, dialogs, menus and popovers.
 *
 * It exists so that "which layer does this Escape / this outside click belong
 * to" has one answer. Before it, every popover listened to the whole window on
 * its own and guessed whether something sat above it by querying the DOM for a
 * list of class names - a list each copy kept slightly differently. Now a layer
 * registers when it opens and only the top one acts: one Escape closes one
 * layer, and a click inside a confirm dialog never also closes the popover
 * underneath it.
 *
 * The tooltip layer subscribes too: any layer opening or closing withdraws the
 * visible tip, so a tip is never left painted on top of a surface it does not
 * belong to.
 *
 * Plain module state rather than a zustand store: nothing renders from it, and
 * a store would invite exactly the selector-returns-a-fresh-array render loop
 * this codebase keeps relearning.
 */
interface Layer {
    id: number
    /** The layer's own element, read lazily (it may mount after registering). */
    el: () => Element | null
}

let layers: Layer[] = []
let nextId = 1
const listeners = new Set<() => void>()

function emit(): void {
    for (const fn of listeners) fn()
}

/** Register a layer as the new top. Returns its id, for `closeLayer`/`isTopLayer`. */
export function openLayer(el: () => Element | null = () => null): number {
    const id = nextId++
    layers = [...layers, { id, el }]
    emit()
    return id
}

/** Remove a layer, wherever it sits (an inner layer may close before an outer one). */
export function closeLayer(id: number): void {
    const before = layers.length
    layers = layers.filter((l) => l.id !== id)
    if (layers.length !== before) emit()
}

export function isTopLayer(id: number): boolean {
    return layers.length > 0 && layers[layers.length - 1].id === id
}

/**
 * How many layers opened after `id` and are still open: 0 while `id` is the
 * top, or is gone. A context menu reads it to stand down when a window opens
 * over it by chord (Ctrl+K, F1) - left open, it was a second focus owner
 * drawn over the new window's scrim.
 */
export function layersAbove(id: number): number {
    const i = layers.findIndex((l) => l.id === id)
    return i < 0 ? 0 : layers.length - 1 - i
}

export function layerCount(): number {
    return layers.length
}

/**
 * Is a modal open - a layer whose element is `aria-modal="true"` (a confirm, a
 * prompt, a `Modal`)? Popovers and menus are layers too, and are not modal.
 *
 * Read by the view chords: `Ctrl+1..5` used to switch the view behind an open
 * "Dispatch to an agent" confirm, moving you away from the dialog that was
 * blocking you while leaving it up (ux 2026-12-30 #3). The scrim already says
 * nothing behind it can be used; the keyboard now agrees.
 *
 * `except` is a selector for a modal the caller's key is meant to replace;
 * `within` counts only modals inside an element matching it.
 */
export function modalOpen(except?: string, within?: string): boolean {
    return layers.some((l) => {
        const el = l.el()
        if (el?.getAttribute("aria-modal") !== "true") return false
        return !(except && el.matches(except)) && !(within && !el.closest(within))
    })
}

/** The element of the layer below `id`, if any - where focus goes when `id`'s own return target is gone. */
export function layerBelow(id: number): Element | null {
    const i = layers.findIndex((l) => l.id === id)
    return i > 0 ? layers[i - 1].el() : null
}

/** Called after every open/close. Returns the unsubscribe. */
export function onLayersChange(fn: () => void): () => void {
    listeners.add(fn)
    return () => {
        listeners.delete(fn)
    }
}

/** Test seam: forget every layer and listener. */
export function resetLayers(): void {
    layers = []
    listeners.clear()
}
