/**
 * The decision "is it safe to stop", separated from the dialog that asks it.
 *
 * The renderer knows how many agents are live and cannot veto a window close;
 * main can veto and did not know. This module holds the half of that fix that
 * is worth testing: given the live agent ids, does the user need to be asked,
 * and what does the question say? It imports nothing from `electron` — no
 * `dialog` — so a unit test can call it directly.
 *
 * Two questions live here, the window close and the update restart, because
 * they are the same question: "N agents are still running, stop them?". The
 * update restart used to skip it entirely (`quitAndInstall` quits through
 * `before-quit`, which latches `quitDecided` before any window is asked), so
 * "Restart & install" killed live agents without a word.
 *
 * Unsaved Editor buffers ride on the same questions (round 8). They are the
 * other thing a quit destroys without a trace, and the renderer, which holds
 * them, cannot veto a close either. They are a second clause in the SAME
 * dialog, never a second dialog: two modals in a row is the one way to make
 * the agents question get dismissed unread.
 */

import { escapeName } from "../shared/worktreeInclude"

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

function fileLine(n: number): string {
    return n === 1 ? "1 file has unsaved changes" : `${n} files have unsaved changes`
}

function shellLine(n: number): string {
    return n === 1 ? "1 terminal is still running a process" : `${n} terminals are still running processes`
}

/** "a", "a and b", "a, b and c"; empty parts are skipped. */
function joinAnd(parts: string[]): string {
    const p = parts.filter((x) => x !== "")
    return p.length <= 1 ? (p[0] ?? "") : `${p.slice(0, -1).join(", ")} and ${p[p.length - 1]}`
}

/** Both facts in one headline: "2 agents are still running and 1 file has unsaved changes". */
function bothLine(agents: number, files: number): string {
    return `${countLine(agents)} and ${fileLine(files)}`
}

/**
 * Up to three file names, then "and N more". Not de-duplicated, unlike
 * `nameList`: two unsaved `index.ts` from two projects are two files of work,
 * and the headline already counted both.
 */
function fileList(files: string[]): string {
    return files.length <= 3 ? files.join(", ") : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`
}

/** The most file names main keeps from the renderer, and the longest one. */
const UNSAVED_CAP = 500
const NAME_CAP = 120

/**
 * The renderer's unsaved-file report, made safe to put in a dialog: an array
 * of non-empty strings, capped in count and length. Anything else is "no
 * unsaved files" - a malformed report must not be able to block a close.
 */
export function cleanUnsaved(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    return raw
        .slice(0, UNSAVED_CAP)
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        // Escaped before the cap: a bidi override (U+202E is legal in a
        // Windows file name) would otherwise reorder the dialog line, and a
        // newline would forge one. Shown as a visible `\u{202e}`, never
        // stripped, so the name cannot turn into a different real-looking one.
        .map(escapeName)
        .map((x) => (x.length > NAME_CAP ? x.slice(0, NAME_CAP - 1) + "…" : x))
}

function nameList(agents: string[]): string {
    const names = [...new Set(agents)].sort()
    return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
}

/**
 * `null` when nothing is running and the close should just proceed.
 *
 * Counts agents, and shells that are running a process (`shells`: one entry
 * per busy shell, holding the names of what it runs; see shellBusy.ts), never
 * a terminal as such. A plain shell sitting at its prompt is not work in
 * progress, and prompting for one would train the user to dismiss the dialog
 * without reading it — at which point the veto protects nothing.
 *
 * "Keep running (minimize)" is a minimize, not a background mode: there is no
 * tray and no process that outlives the window. The detail says so in plain
 * words, because the tempting misreading ("my agents are safe now") is false
 * for the restarts that actually happen — an update, a crash, a reboot.
 */
export function closePrompt(agents: string[], unsaved: string[] = [], shells: string[][] = []): ClosePrompt | null {
    const n = agents.length
    const f = unsaved.length
    const k = shells.length
    if (n === 0 && f === 0 && k === 0) return null
    // Unsaved files alone: no minimize. Minimizing protects a running process;
    // it does nothing for a buffer, and Cancel is how you get back to save it.
    if (n === 0 && k === 0)
        return {
            message: fileLine(f),
            detail: `Closing DevDeck discards your edits to ${fileList(unsaved)}.\n\nCancel, then save ${f === 1 ? "it" : "them"} in the Editor.`,
            buttons: ["Cancel", "Discard edits and close"],
            actions: ["cancel", "close"]
        }
    const headline = joinAnd([n > 0 ? countLine(n) : "", k > 0 ? shellLine(k) : "", f > 0 ? fileLine(f) : ""])
    const stops: string[] = []
    if (n > 0) stops.push(`Closing DevDeck stops ${n === 1 ? "it" : "them"} immediately: ${nameList(agents)}.`)
    if (k > 0)
        stops.push(
            `${n > 0 ? "It also stops" : "Closing DevDeck stops"} what ${k === 1 ? "a terminal is" : "your terminals are"} running: ${nameList(shells.flat())}.`
        )
    const who = n > 0 && k === 0 ? (n === 1 ? "The agent keeps" : "Agents keep") : "Everything keeps"
    const workDetail =
        `${stops.join(" ")}\n\n` +
        `Keep running minimizes the window instead. ${who} running only while DevDeck is open: an update, a crash or a reboot still stops ${n + k === 1 ? "it" : "them"}.`
    if (f === 0)
        return {
            message: headline,
            detail: workDetail,
            buttons: ["Cancel", "Keep running (minimize)", "Close anyway"],
            actions: ["cancel", "minimize", "close"]
        }
    return {
        message: headline,
        detail: `${workDetail}\n\nClosing also discards your edits to ${fileList(unsaved)}. Keep running does not save them.`,
        buttons: ["Cancel", "Keep running (minimize)", "Close and discard edits"],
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
export function installPrompt(agents: string[], unsaved: string[] = []): InstallPrompt | null {
    const n = agents.length
    const f = unsaved.length
    if (n === 0 && f === 0) return null
    if (n === 0)
        return {
            message: fileLine(f),
            detail: `Restarting to install the update discards your edits to ${fileList(unsaved)}.\n\nCancel, then save ${f === 1 ? "it" : "them"} in the Editor.`,
            buttons: ["Cancel", "Restart and discard edits"],
            actions: ["cancel", "install"]
        }
    const it = n === 1 ? "it" : "them"
    const agentsDetail =
        `Restarting to install the update stops ${it} immediately: ${nameList(agents)}.\n\n` +
        "Install when agents are done waits until every agent has reported finishing its turn (Claude's Stop hook), then restarts. " +
        "An agent that hasn't reported since it started (hooks off, or never given a prompt) keeps it waiting until you close that pane. You can cancel the wait from Settings > About."
    if (f === 0)
        return {
            message: countLine(n),
            detail: agentsDetail,
            buttons: ["Cancel", "Install when agents are done", "Restart now"],
            actions: ["cancel", "wait", "install"]
        }
    // The wait honours unsaved files too (installGate's `unsaved`): it will not
    // restart while one is unsaved, so the edits are never what it discards.
    return {
        message: bothLine(n, f),
        detail: `${agentsDetail}\n\nRestart now also discards your edits to ${fileList(unsaved)}. Waiting does not: it also waits until every file is saved.`,
        buttons: ["Cancel", "Install when agents are done", "Restart now and discard edits"],
        actions: ["cancel", "wait", "install"]
    }
}

/**
 * Asked when "Restart & install" is pressed again while an install is already
 * waiting. `busy` is the agents not yet proven done. Index 0 keeps waiting,
 * which is the no-op: Esc changes nothing.
 */
export function waitingPrompt(busy: string[], unsaved: string[] = []): WaitingPrompt {
    const n = busy.length
    const f = unsaved.length
    const agentsPart =
        n === 0
            ? f === 0
                ? "No agent is still working; it installs in a moment."
                : "No agent is still working."
            : `Not reported done yet: ${nameList(busy)}. Restart now stops ${n === 1 ? "it" : "them"} immediately.`
    const filesPart =
        f === 0
            ? ""
            : `\n\n${fileLine(f)}: ${fileList(unsaved)}. The update waits until ${f === 1 ? "it is" : "they are"} saved; Restart now discards the edits.`
    return {
        message: n === 0 && f > 0 ? "The update is waiting for unsaved files" : "The update is waiting for agents to finish",
        detail: agentsPart + filesPart,
        buttons: ["Keep waiting", "Stop waiting", f === 0 ? "Restart now" : "Restart now and discard edits"],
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
