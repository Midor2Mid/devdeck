// The one list of keyboard shortcuts. Two surfaces show it — the F1 overlay
// (ShortcutsModal) and Settings → Shortcuts — and before this module they were
// two hand-maintained arrays that had drifted apart: Settings still said "New
// Claude session" and listed ten of the twenty-five bindings, while the overlay
// still called Ctrl+Shift+J "Agents inbox" after that drawer was deleted. A
// reference that contradicts itself is worse than no reference, and README now
// points at F1 as the current one, so both must read from here.
//
// Keep in sync with the real handlers: App.tsx (global + Alt panes), the map in
// TerminalView.tsx (Terminal), BrowserPanel.tsx (Browser) and EditorPanel.tsx
// (Monaco commands).

export type ShortcutGroup = { title: string; items: [keys: string, desc: string][] }

/**
 * The grouped shortcut reference.
 *
 * @param viewNames Deck view names in deck order (`DECK_VIEWS.map(v => v.name)`),
 *   passed in rather than imported so this module stays free of React and the
 *   store, and so the Ctrl+1…N row can never claim a range the deck doesn't have.
 */
export function shortcutGroups(viewNames: string[]): ShortcutGroup[] {
    const views: [string, string][] =
        viewNames.length > 0
            ? [
                  [
                      `Ctrl + 1 … ${viewNames.length}`,
                      `Switch view (${viewNames[0]} … ${viewNames[viewNames.length - 1]})`
                  ]
              ]
            : []
    return [
        {
            title: "Global",
            items: [
                // Also File -> Open Folder... in the application menu, which is
                // where a stranger looks first; the menu replays this chord
                // rather than owning a second path to the same dialog.
                ["Ctrl + O", "Open a folder as a project (not in a terminal)"],
                // Inside a focused terminal Ctrl+K and Ctrl+O are the shell's
                // (kill line, operate-and-get-next), so find-anything has a
                // second chord that works there too.
                ["Ctrl + K", "Find anything - a session, a project, a command (not in a terminal)"],
                ["Ctrl + Shift + P", "Find anything, from inside a terminal too"],
                ["Ctrl + Shift + K", "Recent project - hold Ctrl and tap K to walk back, release to switch, Esc to stay"],
                ...views,
                ["Ctrl + Tab", "Next session (shells included)"],
                ["Ctrl + Shift + Tab", "Previous session"],
                // Not the Inbox drawer, which no longer exists: this jumps to the
                // agent that has been waiting on you longest.
                ["Ctrl + Shift + J", "Jump to the agent waiting on you longest"],
                // Lives in App.tsx, not TerminalView, so it works from any view -
                // it switches to Terminal on the way.
                ["Ctrl + Shift + I", "Prompt composer (switches to Terminal)"],
                ["Ctrl + Shift + F", "Search across projects (outside the Terminal view)"],
                ["Ctrl + Shift + R", "Review with agents (outside the Browser view)"],
                ["F1", "This shortcuts list"],
                ["Shift + F1", "What DevDeck's words mean (glossary)"],
                // The native menu bar is hidden until Alt (autoHideMenuBar in
                // main/index.ts). This row is where a new user learns that.
                // Outside Terminal: there the same chords size the terminal's
                // text (below). The View menu and the palette zoom from any view.
                ["Ctrl + = / -", "Zoom the whole interface in / out (Ctrl + 0 resets; in Terminal use the palette: Zoom interface)"],
                ["Alt", "Show the menu bar (File, View, Help)"]
            ]
        },
        {
            title: "Terminal",
            items: [
                ["Ctrl + Shift + T", "New shell terminal"],
                // Whichever agent is first in Settings → Agents, which is not
                // necessarily Claude.
                ["Ctrl + Shift + Enter", "New session with your primary agent"],
                ["Ctrl + Shift + W", "Close active pane"],
                ["Ctrl + Shift + \\", "Split right"],
                // The first AI-mode preset, never a normal-mode command.
                ["Ctrl + Alt + \\", "Split right with your primary agent"],
                ["Ctrl + Shift + -", "Split down"],
                ["Ctrl + Shift + ]", "Next tab"],
                ["Ctrl + Shift + [", "Previous tab"],
                ["Ctrl + Shift + F", "Find in terminal"],
                ["Ctrl + Shift + Z", "Zoom the focused pane, and back"],
                ["Ctrl + = / -", "Bigger / smaller terminal text (Ctrl + 0 resets, Ctrl + wheel too)"],
                ["Alt + 1 … 9", "Jump to a session in this project (9 = the last)"],
                // Windows Terminal's own pane chord; Alt+B / Alt+F still move by
                // word in readline shells.
                ["Alt + arrows", "Move focus to the pane in that direction"],
                // Also from a focused divider: Tab to it and use the arrows.
                ["Ctrl + Alt + Shift + arrows", "Resize the focused pane - moves its divider that way"]
            ]
        },
        {
            // Both also work with focus inside the page: main forwards them
            // from the webview (main/browserKeys.ts).
            title: "Browser",
            items: [
                ["Ctrl + L", "Focus the address bar"],
                ["Ctrl + Shift + R", "Reload without the cache"]
            ]
        },
        {
            title: "Editor",
            items: [["Ctrl + S", "Save file"]]
        }
    ]
}

/**
 * One binding's keys, one chip each: `"Ctrl + Shift + K"` -> `["Ctrl", "Shift", "K"]`.
 *
 * The F1 reference used to set the whole string in one `<kbd>`, so the `+`
 * separators were set as key text and read as part of a key. Split on the
 * spaced ` + ` only, so a bare `+` or `-` that IS a key survives as a key.
 */
export function keyParts(keys: string): string[] {
    return keys
        .split(" + ")
        .map((k) => k.trim())
        .filter((k) => k !== "")
}

/**
 * A row's description as what it does and, after the first spaced " - ", how.
 * `"Recent project - hold Ctrl and tap K to walk back, ..."` -> label "Recent
 * project", note "hold Ctrl and tap K ...". Beside its key chips the whole
 * sentence wrapped to six lines in F1's half-width column (ux 2027-01-05 #7);
 * both references set the note as a second, quieter line under the row.
 */
export function descParts(desc: string): { label: string; note: string | null } {
    const at = desc.indexOf(" - ")
    if (at < 0) return { label: desc, note: null }
    return { label: desc.slice(0, at), note: desc.slice(at + 3) }
}
