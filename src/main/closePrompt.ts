/**
 * The decision "is it safe to stop", separated from the dialog that asks it.
 *
 * The renderer knows how many agents are live and cannot veto a window close;
 * main can veto and did not know. This module holds the half of that fix that
 * is worth testing: given the live agent ids, does the user need to be asked,
 * and what does the question say? It imports nothing — no `electron`, no
 * `dialog` — so a unit test can call it directly.
 *
 * Two questions live here, the window close and the update restart, because
 * they are the same question: "N agents are still running, stop them?". The
 * update restart used to skip it entirely (`quitAndInstall` quits through
 * `before-quit`, which latches `quitDecided` before any window is asked), so
 * "Restart & install" killed live agents without a word.
 */

/**
 * A modal question whose buttons are mapped to actions by position.
 *
 * `actions[i]` is what `buttons[i]` does, so the caller dispatches on a name
 * and never on a bare index — the third button was added later, and an index
 * comparison is exactly where that kind of change silently re-points "Close"
 * at "Cancel". Index 0 is ALWAYS `"cancel"`, and callers pass it as both
 * `defaultId` and `cancelId`: Enter and Esc must never stop an agent.
 */
export interface Prompt<A extends string> {
    /** Headline of the dialog. */
    message: string
    /** Second line, naming what would be lost. */
    detail: string
    /** Button labels, in order. */
    buttons: string[]
    /** What each button does; same order and length as `buttons`. `actions[0]` is `"cancel"`. */
    actions: A[]
}

export type CloseAction = "cancel" | "minimize" | "close"
export type ClosePrompt = Prompt<CloseAction>

export type InstallAction = "cancel" | "wait" | "install"
export type InstallPrompt = Prompt<InstallAction>

export type WaitingAction = "keep" | "stop" | "install"
export type WaitingPrompt = Prompt<WaitingAction>

function countLine(n: number): string {
    return n === 1 ? "1 agent is still running" : `${n} agents are still running`
}

function nameList(agents: string[]): string {
    const names = [...new Set(agents)].sort()
    return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
}

/**
 * `null` when nothing is running and the close should just proceed.
 *
 * Deliberately counts *agents*, not terminals. A plain shell sitting at a
 * prompt is not work in progress, and prompting for one would train the user
 * to dismiss the dialog without reading it — at which point the veto protects
 * nothing.
 *
 * "Keep running (minimize)" is a minimize, not a background mode: there is no
 * tray and no process that outlives the window. The detail says so in plain
 * words, because the tempting misreading ("my agents are safe now") is false
 * for the restarts that actually happen — an update, a crash, a reboot.
 */
export function closePrompt(agents: string[]): ClosePrompt | null {
    const n = agents.length
    if (n === 0) return null
    const it = n === 1 ? "it" : "them"
    return {
        message: countLine(n),
        detail:
            `Closing DevDeck stops ${it} immediately: ${nameList(agents)}.\n\n` +
            `Keep running minimizes the window instead. ${n === 1 ? "The agent keeps" : "Agents keep"} running only while DevDeck is open: an update, a crash or a reboot still stops ${it}.`,
        buttons: ["Cancel", "Keep running (minimize)", "Close anyway"],
        actions: ["cancel", "minimize", "close"]
    }
}

/**
 * The same question for "Restart & install". `null` when nothing is running
 * and the install should just go ahead.
 *
 * "Install when agents are done" waits for each agent's declared `Stop` (the
 * hook Claude Code sends at the end of a turn) — never for silence, which is a
 * guess. The detail names the consequence of that strictness: an agent that
 * has sent no Stop since its process started (hooks not on, a CLI without
 * them, or a freshly resumed agent nobody has prompted yet) keeps the install
 * waiting until its pane is closed or the wait is cancelled.
 */
export function installPrompt(agents: string[]): InstallPrompt | null {
    const n = agents.length
    if (n === 0) return null
    const it = n === 1 ? "it" : "them"
    return {
        message: countLine(n),
        detail:
            `Restarting to install the update stops ${it} immediately: ${nameList(agents)}.\n\n` +
            "Install when agents are done waits until every agent has reported finishing its turn (Claude's Stop hook), then restarts. " +
            "An agent that hasn't reported since it started (hooks off, or never given a prompt) keeps it waiting until you close that pane. You can cancel the wait from Settings > About.",
        buttons: ["Cancel", "Install when agents are done", "Restart now"],
        actions: ["cancel", "wait", "install"]
    }
}

/**
 * Asked when "Restart & install" is pressed again while an install is already
 * waiting. `busy` is the agents not yet proven done. Index 0 keeps waiting,
 * which is the no-op: Esc changes nothing.
 */
export function waitingPrompt(busy: string[]): WaitingPrompt {
    const n = busy.length
    return {
        message: "The update is waiting for agents to finish",
        detail:
            n === 0
                ? "No agent is still working; it installs in a moment."
                : `Not reported done yet: ${nameList(busy)}. Restart now stops ${n === 1 ? "it" : "them"} immediately.`,
        buttons: ["Keep waiting", "Stop waiting", "Restart now"],
        actions: ["keep", "stop", "install"]
    }
}

/**
 * The action behind a dialog answer. An index the prompt does not know (a
 * dialog that returned something unexpected) maps to `actions[0]`, the
 * harmless answer, never to whatever happens to sit at that position.
 */
export function actionAt<A extends string>(p: Prompt<A>, index: number): A {
    return p.actions[index] ?? p.actions[0]
}
