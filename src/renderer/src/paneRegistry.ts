import type { Terminal } from "@xterm/xterm"
import type { SearchAddon } from "@xterm/addon-search"
import type { IDisposable } from "@xterm/xterm"

// Lets non-pane UI (e.g. the find bar) reach a mounted pane's terminal/search.
// Each TerminalPane registers itself by termId on mount and removes on unmount.
export interface PaneHandle {
    term: Terminal
    search: SearchAddon
    /** The find bar's subscription to this pane's match count, once it has searched here. */
    findSub?: IDisposable
    /**
     * Start this pane with `cmd` through its own spawn (set once the pane can
     * spawn). Resume all uses it so a pane on screen is started by itself;
     * `inferred` shows the pane's "resumed by inference" marker.
     */
    resume?: (cmd: string, inferred: boolean) => void
    /**
     * Press this pane's own dead-bar Restart (set once the pane can spawn).
     * The deck key's menu uses it. False when there was nothing to restart.
     */
    restart?: () => boolean
}

export const paneRegistry = new Map<string, PaneHandle>()
