import { chordFor } from "../../shared/chords"

/**
 * Which zoom step a key event asks for: 1 in, -1 out, 0 back to the default,
 * or null when it is not a zoom chord. Read by the interface zoom (App.tsx)
 * and the Terminal's font zoom (TerminalView.tsx), so the two cannot disagree
 * about what Ctrl+= is. Pure, so every layout case is tested without a window.
 *
 * Zoom in is matched on the CHARACTER first: "+" or "=", Shift or not. On a
 * US layout Ctrl+Shift+= types "+", the key the menu names; on de-DE "+" has
 * its own key (code BracketRight) and "=" is Shift+0. Matching `e.code` alone
 * missed both. Everything else is matched on the physical key and refuses
 * Shift, because the Shift chords on those keys belong to other commands
 * (Ctrl+Shift+- splits a terminal pane down).
 */
export function zoomChordStep(e: {
    ctrlKey: boolean
    metaKey?: boolean
    altKey: boolean
    shiftKey: boolean
    key: string
    code: string
}): -1 | 0 | 1 | null {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
    if (e.key === "+" || e.key === "=") return 1
    if (e.shiftKey) return null
    switch (e.code) {
        case "Equal":
        case "NumpadAdd":
            return 1
        case "Minus":
        case "NumpadSubtract":
            return -1
        case "Digit0":
            return 0
        default:
            return null
    }
}

/** One palette row for the interface zoom. */
export interface ZoomCommand {
    id: string
    title: string
    kbd?: string
    step: -1 | 0 | 1
}

/**
 * The palette's interface-zoom rows. They exist because the Terminal view
 * gives Ctrl+= / Ctrl+- / Ctrl+0 to the terminal's text, which left no way
 * to reset the interface from there but the hidden menu bar.
 *
 * `factor` is main's applied zoom: a number names it on the reset row,
 * `undefined` (not asked yet) and `null` (the ask failed) name nothing rather
 * than a 100% nobody measured. The chords are shown only where they do this:
 * in the Terminal view the same keys size the terminal's text. Pure.
 */
export function zoomCommands(factor: number | null | undefined, terminalView: boolean): ZoomCommand[] {
    // The same source as View > Zoom's labels, so the menu and the palette agree.
    const kbd = (a: "zoomIn" | "zoomOut" | "zoomReset"): string | undefined =>
        chordFor(a, { terminalView }) ?? undefined
    const now = typeof factor === "number" ? ` (now ${Math.round(factor * 100)}%)` : ""
    return [
        { id: "zoom:in", title: "Zoom interface in", kbd: kbd("zoomIn"), step: 1 },
        { id: "zoom:out", title: "Zoom interface out", kbd: kbd("zoomOut"), step: -1 },
        { id: "zoom:reset", title: `Zoom interface back to 100%${now}`, kbd: kbd("zoomReset"), step: 0 }
    ]
}
