import { createKeeper } from "./scrollbackKeeper"
import { useStore, SHELL } from "./store"
import { useSettings } from "./settings"
import { collectLeaves } from "./layout"
import { windowsPtyOption } from "./xtermCompat"
import { serializeBuffer } from "./serializeBuffer"
import { CAPTURE_TICK_MS } from "../../shared/scrollback"

export const scrollbackKeeper = createKeeper({
    serialize: (buffer, cols, rows, sizes) => serializeBuffer(buffer, cols, rows, sizes, windowsPtyOption()),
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
    setInterval(() => void scrollbackKeeper.tick(), CAPTURE_TICK_MS)
    const s = useStore.getState()
    if (s.persistBlocked?.file === "workspace.json") return
    const keep = Object.values(s.tabsByProject).flatMap((tabs) => tabs.flatMap((t) => collectLeaves(t.root)))
    void scrollbackKeeper.prune(keep)
}
