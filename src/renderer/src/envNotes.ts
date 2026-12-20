/**
 * Project env names that change what DevDeck itself can see, as opposed to
 * what the agent sees.
 *
 * `CLAUDE_CONFIG_DIR` points Claude Code at another config folder, which is how
 * a project is pinned to a second Claude login. It works - the project's env is
 * merged into every pane - but DevDeck reads transcripts from the fixed
 * `~/.claude/projects` (usage, transcripts, board activity, ideas), so every
 * reader would silently miss that project's sessions. Silent is the failure
 * this warns about; teaching the readers the other folder is parked work.
 */
export const CLAUDE_CONFIG_DIR = "CLAUDE_CONFIG_DIR"

/**
 * True when an enabled row names `CLAUDE_CONFIG_DIR`. Case-insensitive because
 * Windows env names are: `claude_config_dir` reaches the CLI just the same.
 * A disabled row is never injected, so it changes nothing and warns nothing.
 */
export function setsClaudeConfigDir(rows: Array<{ key: string; enabled?: boolean }>): boolean {
    return rows.some((r) => r.enabled !== false && r.key.trim().toUpperCase() === CLAUDE_CONFIG_DIR)
}
