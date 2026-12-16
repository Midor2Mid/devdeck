import { cleanLine } from "./safeText"

// A comment-mode pick: the element the user clicked in a page in the Browser
// panel. The picker runs in an isolated world (src/main/browserPicker.ts), so a
// page cannot reach its code. The FIELDS are still page-authored, though: the
// element's id, class and text are whatever the page put there, and they end up
// in a prompt typed into an agent. So main validates the shape before it
// answers the renderer, and the renderer validates again.

/** A comment-mode click, as the picker reports it. */
export interface PickedElement {
    selector: string
    tag: string
    text: string
    url: string
}

/** Per-field caps, in characters, applied after cleaning. */
export const PICK_CAP = { selector: 200, text: 120, url: 500 } as const

function field(v: unknown, cap: number): string | null {
    if (typeof v !== "string") return null
    return cleanLine(v).slice(0, cap)
}

/**
 * Turn whatever the picker returned into a `PickedElement`, or null.
 *
 * Every field must be a string (a non-string is refused, never coerced); each
 * is cleaned to one line with no control, bidi or zero-width characters and
 * capped. A selector that is empty after cleaning is refused. A tag that is
 * not a plain tag name becomes "" rather than refusing the pick.
 */
export function validatePick(raw: unknown): PickedElement | null {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
    const o = raw as Record<string, unknown>
    const selector = field(o.selector, PICK_CAP.selector)
    const text = field(o.text, PICK_CAP.text)
    const url = field(o.url, PICK_CAP.url)
    if (!selector || text === null || url === null) return null
    const tag = typeof o.tag === "string" && /^[a-z][a-z0-9-]{0,30}$/.test(o.tag) ? o.tag : ""
    return { selector, tag, text, url }
}
