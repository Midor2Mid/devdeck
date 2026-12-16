import { validatePick, type PickedElement } from "../../shared/browserPick"

// What the renderer does with the answer to one window.api.browser.pick call.
// Main runs the picker in an isolated world and validates the result
// (src/main/browserPicker.ts); this decides whether the answer still matters
// and validates it again (defence in depth: main's check is one module away
// from being skipped by a refactor).

export type PickDecision =
    /** A stale answer (a newer pick was started, or mode went off): drop it. */
    | { kind: "ignore" }
    /** Show the comment modal for this element. */
    | { kind: "accept"; picked: PickedElement }
    /** No pick because the page is navigating: the next dom-ready starts another. */
    | { kind: "wait" }
    /** No pick and no navigation (Escape, or the picker could not run): mode goes off. */
    | { kind: "off" }

export interface PickState {
    /** The sequence number of the pick this answer belongs to. */
    mine: number
    /** The sequence number of the latest pick started (or cancelled). */
    current: number
    /** Comment mode is on. */
    mode: boolean
    /** A main-frame cross-document navigation started and its dom-ready has not come. */
    navigating: boolean
    /**
     * A comment is open in the modal. Its element and typed note belong to the
     * user: a late pick must not replace the one or clear the other (review I1).
     */
    editing: boolean
}

export function judgePick(s: PickState, raw: unknown): PickDecision {
    if (s.mine !== s.current || !s.mode || s.editing) return { kind: "ignore" }
    const picked = validatePick(raw)
    if (picked) return { kind: "accept", picked }
    return s.navigating ? { kind: "wait" } : { kind: "off" }
}
