/**
 * DevDeck's own Claude Code hooks file: `<userData>/claude-hooks.json`.
 *
 * Claude panes DevDeck launches get `--settings "<this file>"` (see
 * `shared/hookLaunch.ts`), and the hooks in it post Stop / Notification /
 * UserPromptSubmit / SessionStart / SubagentStart / SubagentStop to the `/hook`
 * route on DevDeck's loopback listener. That is how a DevDeck-launched pane
 * reports its own state without DevDeck writing anything into
 * `~/.claude/settings.json` or a project's `.claude/` — the owner's binding rule.
 *
 * LIFECYCLE FOLLOWS THE LISTENER, and the file exists only while it is up:
 *  - listener running -> the file is (re)written for the live port, and its
 *    path is what `activePath()` returns, so `pty:create` adds the flag;
 *  - listener off, failed, or never started -> the file is removed and
 *    `activePath()` is null, so no pane is launched pointing at a port nothing
 *    is listening on. Removing rather than leaving it inert also cleans up after
 *    a crash that skipped the stop.
 *
 * A failed write leaves `activePath()` null: no flag is better than a flag that
 * names a file that is not there, whose handling is the CLI's business and not
 * something DevDeck has verified.
 *
 * NO SECRET IN IT. The token and the session id are `${VAR}` references Claude
 * resolves from the pane's own environment (`allowedEnvVars`), so the file is
 * safe on disk and identical for every pane.
 *
 * No electron import: the directory is passed in, so this is tested against a
 * real temp folder.
 */
import { join } from "path"
import { unlinkSync } from "fs"
import { atomicWrite } from "./atomic"
import { devdeckHooksFile } from "../shared/attention"
import { launchShellOf } from "../shared/launchPrompt"
import { withHookSettings } from "../shared/hookLaunch"

export const HOOKS_FILE_NAME = "claude-hooks.json"

let active: string | null = null

/** Where the file lives for this profile. */
export function hooksFilePath(userDataDir: string): string {
    return join(userDataDir, HOOKS_FILE_NAME)
}

/** The path to pass with `--settings`, or null while there is no listener/file. */
export function activePath(): string | null {
    return active
}

/**
 * Make the file match the listener: written for `port` when running, removed
 * otherwise. Returns the active path (or null). Never throws — this runs inside
 * the server start/stop IPC handlers, and a disk error here must not turn a
 * working server into a reported failure.
 */
export function syncHooksFile(
    userDataDir: string,
    server: { running: boolean; port: number | null }
): string | null {
    const file = hooksFilePath(userDataDir)
    if (server.running && server.port) {
        try {
            atomicWrite(file, JSON.stringify(devdeckHooksFile(server.port), null, 4) + "\n")
            active = file
        } catch (e) {
            active = null
            console.warn("[claude-hooks] could not write the hooks file; Claude panes start un-hooked:", e)
        }
        return active
    }
    active = null
    try {
        unlinkSync(file)
    } catch {
        /* not there: already the state we want */
    }
    return null
}

/**
 * The line `pty:create` should type into a new pane: `cmd` with the hooks flag
 * when every condition for a hooked launch holds, `cmd` unchanged otherwise.
 *
 *  - an AGENT pane: only those get `DEVDECK_MCP_TOKEN` (`mcpserver.hookEnv`),
 *    and a hook without the token is refused, so flagging a shell pane would
 *    buy a stream of 401s and nothing else;
 *  - a live hooks path (`activePath()`, which is null unless the listener is up);
 *  - a Claude line in a shell `withHookSettings` can quote for.
 */
export function hookedInitialCommand(
    cmd: string | undefined,
    isAgent: boolean,
    shellFile: string,
    hooksPath: string | null
): string | undefined {
    if (!cmd || !isAgent || !hooksPath) return cmd
    return withHookSettings(cmd, hooksPath, launchShellOf(shellFile))
}

/** Test seam: the module state outlives an import. */
export function __resetForTest(): void {
    active = null
}
