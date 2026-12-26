import { useStore } from "./store"
import { useSettings } from "./settings"
import { confirm } from "./confirm"
import { prompt } from "./prompt"
import { toast, undoToast } from "./toast"
import { nextLayoutName, replaceLayoutMessage } from "./layoutPresets"
import { CLOSED_RING_CAP } from "./closedSessions"
import { isPinned } from "./projectMru"
import { collectLeaves } from "./layout"
import type { MenuItem } from "./contextmenu"

export type { MenuItem } from "./contextmenu"

/** The last segment of a folder path, for either separator. */
function folderName(path: string): string {
    return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path
}

/** Ask for a name, save, and say so: a save used to happen with no sign at all. */
async function saveLayout(projectId: string): Promise<void> {
    const taken = useSettings
        .getState()
        .workspacePresets.filter((p) => p.projectId === projectId)
        .map((p) => p.name)
    const fallback = nextLayoutName(taken)
    const name = await prompt({
        title: "Save layout",
        message: "Saves this project's tabs and splits, and what each pane runs.",
        placeholder: fallback,
        confirmLabel: "Save"
    })
    if (name === null) return
    const saved = useStore.getState().saveWorkspacePreset(projectId, name)
    if (!saved) return
    // A typed name already in use is suffixed (uniqueLayoutName); say so, or the
    // toast would name a layout the user cannot find under what they typed.
    const typed = name.trim()
    toast(
        typed && saved !== typed
            ? `"${typed}" was taken, so this layout was saved as "${saved}".`
            : `Saved layout "${saved}". Open it from this project's menu.`
    )
}

/**
 * Open REPLACES the project's tabs - appending was the old behaviour and left a
 * layout you could not tell apart from what was already open. Replacing closes
 * sessions, so it asks first whenever anything is open, and says how many; with
 * nothing open there is nothing to lose and nothing to ask.
 */
async function openLayout(projectId: string, projectName: string, presetId: string, presetName: string): Promise<void> {
    const count = (): { panes: number; runningAgents: number } => {
        const s = useStore.getState()
        const panes = new Set((s.tabsByProject[projectId] ?? []).flatMap((t) => collectLeaves(t.root)))
        // Running = the store's own liveness judgement (spawned this run, no
        // exit, no hold) - the same one the diff-comment target picker uses.
        const runningAgents = s.diffCommentPanes().filter((p) => p.live && panes.has(p.termId)).length
        return { panes: panes.size, runningAgents }
    }
    const before = count()
    if (before.panes > 0) {
        const ok = await confirm({
            title: "Open layout",
            message: replaceLayoutMessage({ projectName, presetName, ...before, ringCap: CLOSED_RING_CAP }),
            confirmLabel: "Replace tabs",
            danger: true
        })
        if (!ok) return
        // The dialog's count is a promise. A pane that appeared while it was up
        // (a phone launch) would be closed without being counted - ask again.
        const after = count()
        if (after.panes > before.panes || after.runningAgents > before.runningAgents) {
            toast("Sessions opened in this project while you were deciding. Nothing was replaced; try again.")
            return
        }
    }
    useStore.getState().openWorkspacePreset(presetId, { replace: true })
}

/** Delete with Undo rather than a dialog: the house pattern for a reversible delete. */
function deleteLayout(presetId: string): void {
    const settings = useSettings.getState()
    const all = settings.workspacePresets
    const index = all.findIndex((p) => p.id === presetId)
    if (index < 0) return
    const removed = all[index]
    useStore.getState().deleteWorkspacePreset(presetId)
    undoToast(`Deleted layout "${removed.name}"`, () => {
        const now = useSettings.getState().workspacePresets
        if (now.some((p) => p.id === removed.id)) return
        const next = [...now]
        next.splice(Math.min(index, next.length), 0, removed)
        useSettings.getState().setWorkspacePresets(next)
    })
}

/** The project context-menu shared by the deck strip label and the Ctrl+K palette. */
export function projectContextMenu(projectId: string): MenuItem[] {
    const s = useStore.getState()
    const project = s.projects.find((p) => p.id === projectId)
    if (!project) return []
    const presets = useSettings.getState().workspacePresets
    const projPresets = presets.filter((pr) => pr.projectId === project.id)
    const hasTabs = (s.tabsByProject[project.id] ?? []).length > 0
    return [
        // Was "Open", which did not say what it opened (the folder? the
        // project?). It makes this the active project - and on the active
        // project's own menu it would do nothing, so it is not offered there.
        ...(s.activeId === project.id
            ? []
            : [{ label: "Switch to this project", onClick: () => s.setActiveProject(project.id) }]),
        { label: "Environment variables…", onClick: () => s.setEnvEditorProject(project.id) },
        { label: "Saved commands…", onClick: () => s.setCommandsEditorProject(project.id) },
        // "Appearance" is Settings' themes-and-styles section; this one is the
        // project's own chip, so it says so.
        { label: "Icon & colour…", onClick: () => s.setIdentityEditorProject(project.id) },
        // Project MCP servers are edited in Settings → MCP; listed here so every
        // per-project setting is reachable from the one project menu.
        { label: "MCP servers…", onClick: () => useSettings.getState().openSettings("mcp") },
        { separator: true },
        {
            label: "Rename…",
            onClick: async () => {
                // Blank restores the folder's own name (main/projects.ts), so the
                // prompt starts from the current name and says so.
                const name = await prompt({
                    title: "Rename project",
                    message: `Shown instead of the folder name. Leave blank to use "${folderName(project.path)}".`,
                    placeholder: folderName(project.path),
                    initialValue: project.name,
                    confirmLabel: "Rename"
                })
                if (name !== null) void s.setProjectMeta(project.id, { name })
            }
        },
        // Pins replaced project groups. They order the Ctrl+K list only - the
        // Recent menu and Ctrl+Shift+K stay by recency, which is their point -
        // so the label names where the pin applies.
        isPinned(project)
            ? { label: "Unpin from Ctrl+K", onClick: () => void s.setProjectMeta(project.id, { pinned: false }) }
            : { label: "Pin to top of Ctrl+K", onClick: () => void s.setProjectMeta(project.id, { pinned: true }) },
        { separator: true },
        ...(hasTabs ? [{ label: "Save layout…", onClick: () => void saveLayout(project.id) }] : []),
        ...projPresets.map((pr) => ({
            label: `Open layout "${pr.name}"`,
            onClick: () => void openLayout(project.id, project.name, pr.id, pr.name)
        })),
        ...projPresets.map((pr) => ({
            label: `Delete layout "${pr.name}"`,
            danger: true,
            onClick: () => deleteLayout(pr.id)
        })),
        { separator: true },
        {
            label: "Remove project",
            danger: true,
            onClick: async () => {
                const ok = await confirm({
                    title: "Remove project",
                    message: `Remove "${project.name}" from DevDeck? The folder won't be deleted, but its tabs/sessions here will close.`,
                    confirmLabel: "Remove",
                    danger: true
                })
                if (ok) s.removeProject(project.id)
            }
        }
    ]
}
