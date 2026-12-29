/**
 * The listening-port range DevDeck accepts for its own servers (Remote and the
 * MCP listener). Below 1024 needs admin on most systems and is where other
 * services live; above 65535 is not a port. Shared so Settings and main judge a
 * port by the same rule - Settings once saved 99999 and, from an emptied field,
 * 0, and main passed either straight to listen().
 */
export const PORT_MIN = 1024
export const PORT_MAX = 65535

/** True for an integer inside [PORT_MIN, PORT_MAX]; false for anything else. */
export function isValidPort(n: unknown): n is number {
    return typeof n === "number" && Number.isInteger(n) && n >= PORT_MIN && n <= PORT_MAX
}

/**
 * A port typed into a field, or `null` when the text is not one. Digits only:
 * "", "0", "8080.5", "8e3" and "99999" are all null, so a caller keeps its
 * stored value rather than clamping to a port nobody typed.
 */
export function parsePort(text: string): number | null {
    const t = text.trim()
    if (!/^\d{1,5}$/.test(t)) return null
    const n = Number(t)
    return isValidPort(n) ? n : null
}

/** A stored port, or `fallback` when what was stored is not a usable one. */
export function portOr(n: unknown, fallback: number): number {
    return isValidPort(n) ? n : fallback
}

/** The sentence main returns when it refuses a port, and Settings' hint. */
export function portRangeMessage(n: unknown): string {
    return `Port ${String(n)} is outside ${PORT_MIN}-${PORT_MAX}.`
}
