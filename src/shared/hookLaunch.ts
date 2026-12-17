/**
 * The `--settings "<DevDeck hooks file>"` flag on a Claude pane's launch line.
 *
 * **Why a flag and not a config write.** Claude Code merges hooks from a
 * `--settings` file with the user's own (`~/.claude/settings.json`, a project's
 * `.claude/`): verified 2026-12-17 by a Stop hook in each, and both fired. So
 * DevDeck can hand its own panes the hooks that report working / waiting / done
 * without writing a byte into any file the user or their repo owns.
 *
 * **Where it is applied.** In main, at `pty:create`, after the renderer has
 * built the line (prompt argument included). Main is the only layer that knows,
 * at the moment of the spawn, whether the listener is really up and whether the
 * hooks file was really written — the same argument `mcpserver.hookEnv` makes —
 * and doing it there covers every launch path (a card, the palette, a restart,
 * a resume) without each having to remember.
 *
 * **Which lines.** The program word must be `claude` (the same executable test
 * the Board uses for transcript matching), unquoted, and the line must not carry
 * its own `--settings` before any quoted text. Anything else is returned
 * unchanged: a pane that does not get the flag is un-hooked and keeps the
 * guess-based reading, which is a fallback, not a failure.
 *
 * **Quoting.** The path is DevDeck's own (`<userData>/claude-hooks.json`), never
 * a string a client supplied, but it is typed into a shell, so it is quoted for
 * that shell — and a path this module cannot quote with certainty is refused
 * (no flag) rather than escaped. Refused, not mapped to look-alikes the way
 * `launchPrompt.ts` maps a prompt: a look-alike in a prompt is still the same
 * sentence to the model, while a look-alike in a path names a different file.
 *
 * No electron, no node builtins: shared, and unit-tested under node.
 */
import type { LaunchShell } from "./launchPrompt"

/**
 * True when a command's program word is `claude` (basename, any .exe/.cmd/.ps1
 * dropped), whatever flags follow. Matched on the command rather than a preset
 * id: a renamed or duplicated Claude preset is still `claude`.
 */
export function isClaudeCommand(command: string): boolean {
    const first = command.trim().split(/\s+/)[0] ?? ""
    const base = first.replace(/^["']|["']$/g, "").split(/[\\/]/).pop() ?? ""
    return base.toLowerCase().replace(/\.(exe|cmd|ps1)$/, "") === "claude"
}

/**
 * Characters that make a path unsafe to type into any shell DevDeck quotes for.
 *
 * Quotes of every kind end a quoted string (PowerShell treats the typographic
 * single quotes as `'`). `%` and `!` expand inside cmd.exe's double quotes, and
 * `claude` on Windows is usually an npm `.cmd` shim, so even a pwsh line ends up
 * re-parsed by cmd. The cmd operators are refused too: PowerShell passes an
 * argument WITHOUT quotes when it has no space, and a bare `&` in a path would
 * then be a command separator to the shim. Control characters would be
 * keystrokes. A real `%APPDATA%\devdeck` path contains none of these.
 */
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH = /["'‘’‚‛`%!^&|<>()$\u0000-\u001f\u007f]/

/** The path, quoted for `shell`, or null when it cannot be carried. */
export function quotePathFor(path: string, shell: LaunchShell): string | null {
    if (!path || UNSAFE_PATH.test(path)) return null
    switch (shell) {
        case "pwsh":
            // Single quotes: no `$`/backtick expansion. Nothing to double, since
            // UNSAFE_PATH already refused every quote character.
            return `'${path}'`
        case "posix":
            return `'${path}'`
        case "cmd":
            return `"${path}"`
        default:
            return null
    }
}

/**
 * `line` with `--settings <path>` inserted straight after the program word, or
 * `line` unchanged when it is not a Claude line, already names its own
 * `--settings`, or the path cannot be quoted for this shell.
 *
 * Straight after the program word, so the flag lands before every argument the
 * renderer appended — in particular before `withInitialPrompt`'s quoted task,
 * which Claude reads as its positional prompt.
 */
export function withHookSettings(line: string, path: string, shell: LaunchShell): string {
    const m = /^(\s*)(\S+)(.*)$/s.exec(line)
    if (!m) return line
    const [, lead, program, rest] = m
    // Unquoted program word only. A quoted one (`"C:\Program Files\claude.exe"`)
    // needs `&` in PowerShell, and splicing into a line DevDeck did not shape
    // is how a working launch becomes a broken one.
    if (/["']/.test(program) || !isClaudeCommand(program)) return line
    // The user's own `--settings` wins. Only the part before the first quote is
    // read, so a task that merely MENTIONS the flag does not switch it off.
    const head = rest.split(/["']/)[0]
    if (/(^|\s)--settings(\s|=|$)/.test(head)) return line
    const quoted = quotePathFor(path, shell)
    if (!quoted) return line
    return `${lead}${program} --settings ${quoted}${rest}`
}
