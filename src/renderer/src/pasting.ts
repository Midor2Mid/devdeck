/**
 * Which panes main is pacing a paste into right now (`pty:pasting`).
 *
 * While a pane is in this set, main's input queue CONSUMES any write to it
 * except exactly "\x03" (main/ptyWriteQueue.ts). Senders that tell the user
 * what they sent - the approval buttons, the broadcast - read this and refuse
 * instead of reporting a send main would drop.
 *
 * It is a mirror, not the authority: it trails main by one IPC hop. A write
 * that races a paste starting in that hop is still consumed by main, which
 * then raises `pty:pasteCancelled` and the pane says so - so the race is
 * reported, never silent. A plain module, not zustand state: nothing renders
 * from it, and a store slice would re-render subscribers on every paste edge.
 */
const pasting = new Set<string>()

export function setPasting(id: string, on: boolean): void {
    if (on) pasting.add(id)
    else pasting.delete(id)
}

export function isPasting(id: string): boolean {
    return pasting.has(id)
}
