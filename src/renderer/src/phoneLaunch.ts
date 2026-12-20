import { useStore, SHELL } from "./store"
import { useSettings, primaryAgentPreset } from "./settings"
import { ptyCreateOpts } from "./paneSpawn"

/**
 * Start a session the phone asked for, without moving the desktop.
 *
 * Two defects closed here, both from the phone's "+ Agent" / "+ Shell":
 *
 * - **Which agent (B2).** It launched `agents[0]`, the bug `primaryAgentPreset`
 *   fixed on the desktop: with a normal-mode command first in Settings, the
 *   phone started a dev server and called it an agent. It now starts exactly
 *   what the desktop's `+ <agent>` button and Ctrl+Shift+Enter start, and with
 *   nothing configured it starts nothing rather than guessing `claude`.
 *
 * - **Whose screen (F2).** It went through `newTabIn`, which makes the target
 *   project active: someone at the PC saw their view jump to whatever the phone
 *   tapped. The tab is now added to its project in the background and nothing
 *   on the desktop is switched - not the project, not the tab, not the view.
 *
 * The second half has a cost the first did not: a pty is normally spawned by
 * its pane mounting, and a background tab's pane does not mount. So the
 * process is spawned here, with the same options the pane would use
 * (`ptyCreateOpts`, the same path `startDevServer` takes for the same reason).
 * When the desktop later opens the tab, the pane's own create re-attaches to
 * this process and replays its output. Without the spawn here, the phone's
 * attach would find no process and call `mobile:open`, which brings the pane on
 * screen - the jump this exists to remove.
 *
 * Not asked here: the hooks-consent dialog a desktop pane raises before the
 * first Claude session. Raising a modal on the desktop is moving it, and
 * skipping the question turns nothing on - main adds the hooks flag only while
 * the listener is already up. The desktop asks at its own next launch.
 *
 * Returns the new session's id, or why nothing was started - a code main turns
 * into the phone's words, so a refusal ends on the phone instead of leaving it
 * on "starting…" (round 6 review S1).
 */
export type PhoneLaunch = { ok: true; termId: string } | { ok: false; reason: "unknown-project" | "no-agent" }

export function launchFromPhone(projectId: string, shell: boolean): PhoneLaunch {
    const s = useStore.getState()
    // Main already checks the id against projects.json; this is the renderer's
    // own list, which is what `newTab` is about to write into.
    const project = s.projects.find((p) => p.id === projectId)
    if (!project) return { ok: false, reason: "unknown-project" }
    const settings = useSettings.getState()
    const agentId = shell ? SHELL : primaryAgentPreset(settings.agents)?.id
    if (!agentId) return { ok: false, reason: "no-agent" }
    const termId = s.newTab(agentId, undefined, undefined, undefined, undefined, {
        background: true,
        projectId
    })
    if (!termId) return { ok: false, reason: "unknown-project" }
    const after = useStore.getState()
    const opts = ptyCreateOpts({
        termId,
        // The same line the pane would start with: a one-shot launch command
        // if one was recorded, else the tab's stored command.
        cmd: after.takeLaunchCommand(termId) ?? after.termInit[termId],
        cwd: after.termCwd[termId] ?? project.path,
        // Placeholder grid: the phone fits it on attach, and the desktop pane
        // resizes it when it mounts.
        cols: 80,
        rows: 24,
        projectId,
        agentId,
        preset: shell ? undefined : settings.agentById(agentId),
        mcp: settings.mcpServer,
        shell: settings.resolveShell(settings.terminal.shell)
    })
    // No shell to run ("Custom" with a blank path): leave the tab unstarted.
    // The phone's attach then asks the desktop to open it, and the pane says
    // why it cannot start - the one case where moving the desktop is the
    // honest outcome, because the fix is on the desktop.
    if (!opts) return { ok: true, termId }
    after.noteSpawnAttempt(termId)
    window.api.pty.create(opts)
    return { ok: true, termId }
}
