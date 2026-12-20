// Whether a split can happen right now, and why not. One predicate for the two
// split buttons AND their chords (DESIGN.md, Disabled controls: a chord may not
// reach what the pointer cannot, and both owe the same answer when refused).
// Pure - unit-tested in isolation.

/**
 * Why splitting is unavailable, or null when it is available.
 *
 * Grid is refused for BOTH directions: it lays every pane out as a card, so a
 * split there lands in a tab you are not looking at. It used to be refused for
 * Split right only, with no reason given for either.
 */
export function splitBlockedReason(layout: string, hasActiveTab: boolean): string | null {
    if (layout === "grid") return "Splits aren't available in Grid. Switch to Tabs to split."
    if (!hasActiveTab) return "Nothing to split yet. Open a terminal first."
    return null
}

/**
 * Why zooming is unavailable, or null. Zoom fills the stage with one pane of a
 * split, so it needs Tabs and at least two panes in the tab.
 */
export function zoomBlockedReason(layout: string, panesInTab: number): string | null {
    if (layout !== "tabs") return "Zoom works in Tabs. Switch to Tabs to zoom a pane."
    if (panesInTab < 2) return "Nothing to zoom: this tab has one pane. Split it first."
    return null
}
