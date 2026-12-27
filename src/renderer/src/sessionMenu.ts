import { useStore } from "./store"
import type { AnySession } from "./store"
import { useSettings, resumeByIdCommand } from "./settings"
import { prompt } from "./prompt"
import { toast } from "./toast"
import { paneRegistry } from "./paneRegistry"
import type { MenuItem } from "./contextmenu"

/**
 * The deck key's right-click menu (ROADMAP item 19): the verbs for one agent
 * session, in the place that represents it. Rename used to live on a
 * double-click, close on the tab, restart on the dead bar, and the resume
 * command nowhere.
 */

/** A hook binding as `agentSessions.all()` returns it (the fields read here). */
export interface SessionBinding {
    cliSessionId: string
    cwd: string
    agentId?: string
}

/**
 * The conversation id this pane is running, or undefined when DevDeck has no
 * record of one. The hook binding wins: it follows the conversation through a
 * `/clear`. It counts only when it is for this agent and this directory, so a
 * reused pane id cannot hand over someone else's conversation. Otherwise the
 * conversation this run resumed the pane into.
 */
export function conversationOf(
    termId: string,
    agentId: string,
    cwd: string | undefined,
    bindings: Record<string, SessionBinding>,
    resumedThisRun: Record<string, string>
): string | undefined {
    const b = bindings[termId]
    if (b && b.cliSessionId && (!b.agentId || b.agentId === agentId) && (!cwd || b.cwd === cwd)) return b.cliSessionId
    return resumedThisRun[termId]
}

/** How long a Restart waits for a pane it just brought on screen to be able to spawn. */
const RESTART_WAIT_MS = 3000

/** Press the pane's own Restart, waiting for it to mount if the jump just put it on screen. */
function restartPane(termId: string, name: string): void {
    const started = Date.now()
    const tryNow = (): void => {
        // Closed while we waited: nothing to restart, and nothing to say.
        if (useStore.getState().paneHold[termId] !== "restart" && !paneRegistry.has(termId)) return
        const restart = paneRegistry.get(termId)?.restart
        if (restart) {
            if (!restart()) toast(`"${name}" is running, so there was nothing to restart.`)
            return
        }
        if (Date.now() - started > RESTART_WAIT_MS) {
            toast(`Couldn't restart "${name}" from here - use Restart on the pane.`)
            return
        }
        setTimeout(tryNow, 100)
    }
    tryNow()
}

async function copyResumeCommand(session: AnySession): Promise<void> {
    const s = useStore.getState()
    const preset = useSettings.getState().agentById(session.agentId)
    if (!preset) return
    const cwd = s.termCwd[session.termId] ?? session.projectPath
    const bindings = (await window.api.agentSessions?.all?.().catch(() => ({}))) ?? {}
    const id = conversationOf(session.termId, session.agentId, cwd, bindings, useStore.getState().resumedThisRun)
    if (!id) {
        toast(`DevDeck has no conversation id for "${session.sessionName}" yet.`)
        return
    }
    // The template is checked before the menu offers this, so a refusal here
    // is the id itself (resumeByIdCommand only accepts a well-formed one).
    const cmd = resumeByIdCommand(preset, id)
    if (!cmd) {
        toast(`The conversation id DevDeck has for "${session.sessionName}" is not one it can pass on.`)
        return
    }
    const ok = await window.api.clipboard.writeText(cmd).catch(() => false)
    toast(ok ? `Copied "${cmd}" - run it in ${cwd}` : "Couldn't copy to the clipboard.")
}

async function newInWorktree(session: AnySession, agentName: string): Promise<void> {
    const branch = await prompt({
        title: `New ${agentName} session in a worktree`,
        message: `Creates a git worktree of ${session.projectName} on a new branch and starts ${agentName} there.`,
        placeholder: "feature/thing",
        confirmLabel: "Start"
    })
    if (branch === null || !branch.trim()) return
    const s = useStore.getState()
    // The worktree is made in the ACTIVE project (newAgentInWorktree).
    if (s.activeId !== session.projectId) s.setActiveProject(session.projectId)
    void useStore.getState().newAgentInWorktree(session.agentId, branch.trim())
}

/**
 * The agent verbs for one session: Restart (only when stopped), then a new
 * session in a worktree and Copy resume command. Shared by the deck key's menu
 * and a terminal tab's, so one session offers the same verbs wherever it is
 * right-clicked.
 */
export function agentSessionItems(session: AnySession): MenuItem[] {
    const s = useStore.getState()
    const preset = useSettings.getState().agentById(session.agentId)
    const agentName = preset?.name ?? "agent"
    const held = s.paneHold[session.termId] === "restart"
    // A resume-by-id template needs the {id} slot; without one there is no
    // command to copy, and the item says so in its own label (a menu item has
    // no tooltip).
    const canCopy = !!preset?.resumeIdArgs?.includes("{id}")
    return [
        // Only a stopped session has a Restart; a running one would be killed.
        ...(held
            ? [
                  {
                      label: "Restart",
                      onClick: () => {
                          useStore.getState().jumpToTerm(session.termId)
                          restartPane(session.termId, session.sessionName)
                      }
                  }
              ]
            : []),
        { label: `New ${agentName} session in a worktree…`, onClick: () => void newInWorktree(session, agentName) },
        {
            label: canCopy ? "Copy resume command" : `Copy resume command (not set for ${agentName})`,
            disabled: !canCopy,
            onClick: () => void copyResumeCommand(session)
        }
    ]
}

/** The items for `session`'s deck key, read at the moment the menu opens. */
export function sessionContextMenu(session: AnySession): MenuItem[] {
    const s = useStore.getState()
    return [
        { label: "Go to session", onClick: () => s.jumpToTerm(session.termId) },
        {
            label: "Rename…",
            onClick: async () => {
                const name = await prompt({
                    title: "Rename session",
                    message: "Shown on the deck key, the tab and Mission.",
                    initialValue: session.sessionName,
                    confirmLabel: "Rename"
                })
                if (name !== null && name.trim()) useStore.getState().renameSession(session.termId, name.trim())
            }
        },
        { separator: true },
        ...agentSessionItems(session),
        { separator: true },
        { label: "Close", danger: true, onClick: () => void useStore.getState().requestClosePane(session.termId) }
    ]
}
