/**
 * The Editor's open files, kept per project.
 *
 * One app-wide list made project A's files stay open beside project B's tree
 * after a switch. Keyed by project id instead, so each project gets its own
 * tabs back, unsaved edits included, when you return to it.
 */
export interface EditorSlot<F> {
    files: F[]
    activePath: string | null
}

export type EditorSlots<F> = Record<string, EditorSlot<F>>

/** The slot for one project; an empty one when it has none yet. Pure. */
export function slotOf<F>(slots: EditorSlots<F>, projectId: string): EditorSlot<F> {
    return slots[projectId] ?? { files: [], activePath: null }
}

/** A new map with one project's slot replaced by `fn(slot)`. Pure. */
export function updateSlot<F>(
    slots: EditorSlots<F>,
    projectId: string,
    fn: (slot: EditorSlot<F>) => EditorSlot<F>
): EditorSlots<F> {
    return { ...slots, [projectId]: fn(slotOf(slots, projectId)) }
}
