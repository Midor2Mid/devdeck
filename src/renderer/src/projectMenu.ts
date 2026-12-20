import { useStore } from "./store"
import { useSettings } from "./settings"
import { confirm } from "./confirm"
import { prompt } from "./prompt"
import type { MenuItem } from "./contextmenu"

export type { MenuItem } from "./contextmenu"

/** The last segment of a folder path, for either separator. */
function folderName(path: string): string {
    return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path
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
        { label: "Open", onClick: () => s.setActiveProject(project.id) },
        { label: "Environment variables…", onClick: () => s.setEnvEditorProject(project.id) },
        { label: "Saved commands…", onClick: () => s.setCommandsEditorProject(project.id) },
        { label: "Appearance…", onClick: () => s.setIdentityEditorProject(project.id) },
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
        // Pins replaced project groups: one way to organise the list, and one
        // that does what it says (pinned projects list first, in pin order).
        project.pinnedAt !== undefined
            ? { label: "Unpin", onClick: () => void s.setProjectMeta(project.id, { pinned: false }) }
            : { label: "Pin to top", onClick: () => void s.setProjectMeta(project.id, { pinned: true }) },
        { separator: true },
        ...(hasTabs ? [{ label: "Save layout as preset", onClick: () => s.saveWorkspacePreset(project.id) }] : []),
        ...projPresets.map((pr) => ({ label: `Open ${pr.name}`, onClick: () => s.openWorkspacePreset(pr.id) })),
        ...projPresets.map((pr) => ({
            label: `Delete ${pr.name}`,
            danger: true,
            onClick: () => s.deleteWorkspacePreset(pr.id)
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
