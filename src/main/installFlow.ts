/**
 * What "Restart & install" does when pressed: the question, then the act.
 *
 * Extracted from index.ts so its re-entry guard and its answer handling are
 * tested; `ask` is the dialog, injected, so this imports nothing from
 * `electron`.
 *
 * Why the question is asked HERE and not in the window close handler:
 * electron-updater's `quitAndInstall` spawns the installer first and only then
 * calls `app.quit()` (`BaseUpdater.quitAndInstall`), and `before-quit` latches
 * `quitDecided` before any window is asked. By the time a close handler could
 * veto, an installer is already running against a live app.
 */
import { actionAt, installPrompt, waitingPrompt, type Prompt } from "./closePrompt"

export interface InstallFlowDeps {
    /** Agent ids of every live agent pty. */
    liveAgents: () => string[]
    /** File names of unsaved Editor buffers. Optional: absent means none. */
    unsaved?: () => string[]
    /** Agents the gate does not yet consider done. */
    busy: () => string[]
    isWaiting: () => boolean
    wait: () => void
    cancel: () => void
    /** The unconditional act (`updater.install`). */
    install: () => void
    /** Shows the dialog, resolves to the clicked index. Index 0 must be default and cancel. */
    ask: (p: Prompt<string>) => Promise<number>
}

export function createInstallFlow(deps: InstallFlowDeps): { request: () => Promise<void> } {
    // A dialog is on screen; a second click must not stack another.
    let asking = false
    return {
        request: async () => {
            if (asking) return
            asking = true
            try {
                if (deps.isWaiting()) {
                    const p = waitingPrompt(deps.busy(), deps.unsaved?.() ?? [])
                    const action = actionAt(p, await deps.ask(p))
                    if (action === "stop") deps.cancel()
                    else if (action === "install") {
                        deps.cancel()
                        deps.install()
                    }
                    return
                }
                const p = installPrompt(deps.liveAgents(), deps.unsaved?.() ?? [])
                if (!p) {
                    deps.install()
                    return
                }
                const action = actionAt(p, await deps.ask(p))
                if (action === "wait") deps.wait()
                else if (action === "install") deps.install()
            } finally {
                asking = false
            }
        }
    }
}
