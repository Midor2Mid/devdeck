// The options a pane's pty is created with, in one place. TerminalPane spawns
// a pane when it mounts; the store spawns the Browser's dev-server pane itself,
// because a background tab's pane is not mounted and would otherwise never run
// (final review C1). Both must ask main for the same process.
import { DEVDECK_TOKEN_ENV } from "../../shared/mcpEnv"
import type { PtyCreateOpts } from "../../preload/index"
import { spawnModel } from "./models"

/** The parts of an agent preset a spawn reads. */
export interface SpawnPreset {
    model?: string
    modelEnv?: string
    apiKeyEnv?: string
}

/**
 * The `pty.create` options for a pane, or null when there is no shell to run
 * (a "custom" shell with a blank path). Agent presets get their model env, the
 * MCP bearer token and their key's env name; a plain shell gets none of them.
 */
export function ptyCreateOpts(a: {
    termId: string
    cmd?: string
    cwd?: string
    cols: number
    rows: number
    projectId: string | undefined
    agentId: string
    preset: SpawnPreset | undefined
    /** The model picked for this launch, if one was; `""` means DevDeck passes none, on purpose. */
    model?: string
    mcp: { enabled: boolean; token: string }
    shell: { file: string; args: string[] } | null
}): PtyCreateOpts | null {
    if (!a.shell) return null
    const env: Record<string, string> = {}
    const model = a.preset ? spawnModel(a.preset.model, a.model) : ""
    if (model && a.preset?.modelEnv) env[a.preset.modelEnv] = model
    // Bearer token for DevDeck's own MCP server. It lives here rather than in
    // .mcp.json because that file is meant to be committed - the file
    // references ${DEVDECK_MCP_TOKEN} and this supplies it. Agent sessions
    // only: a plain shell has no MCP client.
    if (a.preset && a.mcp.enabled && a.mcp.token) env[DEVDECK_TOKEN_ENV] = a.mcp.token
    return {
        id: a.termId,
        cwd: a.cwd,
        initialCommand: a.cmd,
        shell: a.shell,
        cols: a.cols,
        rows: a.rows,
        env: Object.keys(env).length ? env : undefined,
        agentId: a.preset ? a.agentId : undefined,
        keyEnv: a.preset?.apiKeyEnv || undefined,
        projectId: a.projectId
    }
}
