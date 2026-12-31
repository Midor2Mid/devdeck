/**
 * Which chord does a thing, in the view you are in. ONE source for every label
 * that names a chord outside the F1 list: the topbar pill, the palette's zoom
 * rows and the native File and View menus (main builds those from this too).
 *
 * The labels used to be static while the chords are not. In the Terminal view
 * Ctrl+K goes to the shell (`shellOwnsChord`) and Ctrl+= / Ctrl+- / Ctrl+0
 * size the terminal's text (`zoomChordStep`), so the pill said Ctrl+K and
 * View > Zoom In said Ctrl+= in the one view where neither chord did that.
 * A label that names a chord where the chord does something else is a lie;
 * where nothing does it, the label names nothing (`null`).
 *
 * Pure and dependency-free, so main can import it without dragging the
 * renderer in, and every case is tested without a window.
 */

export type ChordAction = "palette" | "zoomIn" | "zoomOut" | "zoomReset"

export interface ChordContext {
    /** The Terminal view is showing - where a terminal holds the keyboard. */
    terminalView: boolean
}

const ZOOM: Record<"zoomIn" | "zoomOut" | "zoomReset", string> = {
    zoomIn: "Ctrl+=",
    zoomOut: "Ctrl+-",
    zoomReset: "Ctrl+0"
}

/** The chord that does `action` here, as the app writes chords ("Ctrl+K"), or null when none does. */
export function chordFor(action: ChordAction, ctx: ChordContext): string | null {
    if (action === "palette") {
        // Ctrl+Shift+P opens the palette from anywhere, a focused terminal
        // included; Ctrl+K only where no shell owns it.
        return ctx.terminalView ? "Ctrl+Shift+P" : "Ctrl+K"
    }
    // In the Terminal view these keys size the terminal's text, not the
    // interface: the menu and the palette rows still zoom the interface there,
    // so they show no chord rather than the wrong one.
    return ctx.terminalView ? null : ZOOM[action]
}

/**
 * The same chord as an Electron accelerator, or undefined to show none.
 * Display only: the menu items that carry it are `registerAccelerator: false`.
 */
export function toAccelerator(chord: string | null): string | undefined {
    return chord ? chord.replace(/^Ctrl\+/, "CmdOrCtrl+") : undefined
}
