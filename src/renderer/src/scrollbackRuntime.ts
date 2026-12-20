import { Terminal } from "@xterm/xterm"
import { SerializeAddon } from "@xterm/addon-serialize"
import { SCROLLBACK_MAX_LINES } from "../../shared/scrollback"
import { createKeeper } from "./scrollbackKeeper"
import { useStore, SHELL } from "./store"
import { useSettings } from "./settings"
import { collectLeaves } from "./layout"

/**
 * Parse `buffer` in a terminal that is never opened, and serialize it.
 *
 * Never attached to the DOM, so it renders nothing; and nothing subscribes to
 * its onData, so any query in the buffer (DA, DSR) that xterm answers goes
 * nowhere - in particular not to the pty.
 */
function serializeBuffer(buffer: string, cols: number, rows: number): Promise<string> {
    const term = new Terminal({
        cols: Math.max(2, cols),
        rows: Math.max(1, rows),
        scrollback: SCROLLBACK_MAX_LINES,
        allowProposedApi: true
    })
    const addon = new SerializeAddon()
    term.loadAddon(addon)
    return new Promise((resolve) => {
        term.write(buffer, () => {
            try {
                resolve(addon.serialize({ scrollback: SCROLLBACK_MAX_LINES, excludeModes: true, excludeAltBuffer: true }))
            } catch {
                resolve("")
            } finally {
                term.dispose()
            }
        })
    })
}

export const scrollbackKeeper = createKeeper({
    serialize: serializeBuffer,
    api: {
        source: (id) => window.api.scrollback.source(id),
        save: (id, text) => window.api.scrollback.save(id, text),
        read: (id) => window.api.scrollback.read(id),
        prune: (keep) => window.api.scrollback.prune(keep),
        clear: () => window.api.scrollback.clear()
    },
    isShell: (id) => useStore.getState().agentOf(id) === SHELL,
    enabled: () => useSettings.getState().terminal.persistShellOutput,
    now: () => Date.now()
})

const TICK_MS = 1000
let started = false

/**
 * Start listening and drop saved output for panes the workspace no longer has.
 * Called by App once the workspace has loaded. Not pruned when workspace.json
 * could not be read: the pane list is then empty because nothing was loaded,
 * not because every pane was closed.
 */
export function startScrollbackKeeper(): void {
    if (started) return
    started = true
    try {
        listen()
    } catch (err) {
        console.error("[scrollback] keeper did not start:", err)
    }
}

function listen(): void {
    window.api.pty.onData(({ id, replay }) => scrollbackKeeper.noteData(id, !!replay))
    setInterval(() => void scrollbackKeeper.tick(), TICK_MS)
    const s = useStore.getState()
    if (s.persistBlocked?.file === "workspace.json") return
    const keep = Object.values(s.tabsByProject).flatMap((tabs) => tabs.flatMap((t) => collectLeaves(t.root)))
    void scrollbackKeeper.prune(keep)
}
