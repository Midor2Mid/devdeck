import { cleanLine } from "../../shared/safeText"

// Comment mode's element pick arrives as a console message from the page, and a
// page can console.log anything. So a pick is accepted only while pick mode is
// on, only once per activation, and only with the per-activation nonce the
// renderer minted when the mode was switched on. The nonce lives in the injected
// script's closure (never on window) and in the renderer, so a page that fires
// the prefix by itself has nothing to put in the nonce field. Everything that
// does get through is still page-authored text, so it is cleaned and capped
// before it can reach an agent prompt.

export const PICK_PREFIX = "DDCOMMENT:"

/** A comment-mode click reported by the injected script. */
export interface PickedElement {
    selector: string
    tag: string
    text: string
    url: string
}

/** nonce is null while pick mode is off or after the activation's one pick was spent. */
export interface PickGate {
    nonce: string | null
}

const CAP = { selector: 200, text: 120, url: 500 }

export function arm(nonce: string): PickGate {
    return { nonce }
}

export function disarm(_gate?: PickGate): PickGate {
    return { nonce: null }
}

function field(v: unknown, cap: number): string | null {
    if (typeof v !== "string") return null
    return cleanLine(v).slice(0, cap)
}

/**
 * Judge one console message. A refusal returns the same gate (a forged message
 * must not disarm the real pick); an acceptance spends the nonce.
 */
export function acceptPick(gate: PickGate, message: string): { picked: PickedElement | null; gate: PickGate } {
    const refuse = { picked: null, gate }
    if (gate.nonce === null || !message.startsWith(PICK_PREFIX)) return refuse
    let raw: unknown
    try {
        raw = JSON.parse(message.slice(PICK_PREFIX.length))
    } catch {
        return refuse
    }
    if (typeof raw !== "object" || raw === null) return refuse
    const o = raw as Record<string, unknown>
    if (typeof o.nonce !== "string" || o.nonce !== gate.nonce) return refuse
    const selector = field(o.selector, CAP.selector)
    const text = field(o.text, CAP.text)
    const url = field(o.url, CAP.url)
    if (!selector || text === null || url === null) return refuse
    // A tag name is [a-z0-9-]; anything else is not a tag the picker produced.
    const tag = typeof o.tag === "string" && /^[a-z][a-z0-9-]{0,30}$/.test(o.tag) ? o.tag : ""
    return { picked: { selector, tag, text, url }, gate: disarm(gate) }
}

/**
 * Name of the in-page arm function. Random per renderer process and defined
 * non-enumerable by the injected script, so a page has no fixed name to hook.
 * Calling it is harmless to a page anyway: it can only replace the nonce with
 * one the renderer will not match.
 */
export const HOOK_KEY = "__dd" + crypto.randomUUID().replace(/-/g, "")

/** The statement that arms (nonce) or disarms (null) the injected picker. */
export function armStatement(nonce: string | null): string {
    return `window[${JSON.stringify(HOOK_KEY)}]&&window[${JSON.stringify(HOOK_KEY)}](${JSON.stringify(nonce)})`
}
