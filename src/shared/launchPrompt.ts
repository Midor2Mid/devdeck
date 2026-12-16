/**
 * Deliver an agent's first prompt as its launch argument (`claude '<task>'`)
 * instead of typing it into the agent once it looks ready.
 *
 * **Why.** An agent pane is a shell; main types the agent's command into it on
 * the shell's first byte (main/pty.ts). Typing the task afterwards means
 * guessing when the agent is listening, and every guess raced the agent's boot:
 * the task landed in a trust dialog (Enter trusted the folder for the user), or,
 * after "No, exit", in the shell as a command. As an argument, the agent itself
 * holds the prompt until its own dialogs are answered, and a declined dialog
 * takes the prompt with it.
 *
 * The line is typed into a shell, so the prompt is quoted for THAT shell, and a
 * prompt this module cannot quote with certainty is refused (`null`). The
 * caller then falls back to the typed path, which fails closed on its own.
 */
import { cleanLine } from "./safeText"

/** How a shell parses the line main types into it. */
export type LaunchShell = "pwsh" | "cmd" | "posix" | "unknown"

/**
 * Longest prompt carried on a command line. Over it the prompt is refused, not
 * cut: a truncated task is a different task, and nothing would say so. cmd.exe's
 * own line limit is 8191, so this leaves room for the command and a long path.
 */
export const MAX_LAUNCH_PROMPT = 2000

/** The shell a pane's shell executable parses lines as. */
export function launchShellOf(file: string | undefined): LaunchShell {
    const base = (file ?? "").trim().replace(/^"|"$/g, "").split(/[\\/]/).pop()?.toLowerCase() ?? ""
    const name = base.replace(/\.exe$/, "")
    if (name === "powershell" || name === "pwsh") return "pwsh"
    if (name === "cmd") return "cmd"
    if (name === "bash" || name === "zsh" || name === "sh" || name === "git-bash") return "posix"
    // wsl.exe, fish, nu, a custom binary: their quoting is not ours to guess.
    return "unknown"
}

/**
 * Characters cmd.exe acts on. `%` and `!` expand even inside double quotes and
 * `"` ends the quoting, so they are refused anywhere; the rest are only safe
 * inside quotes.
 */
const CMD_ALWAYS = /["%!]/
const CMD_UNQUOTED = /[\^&|<>()]/

/**
 * PowerShell's own single-quote characters: the three typographic ones end a
 * single-quoted string exactly like `'` does, so a title with a curly
 * apostrophe could close the quote. Folded to `'` before doubling.
 */
const PWSH_QUOTES = /[‘’‚‛]/g

/**
 * `cmd` with `prompt` appended as one quoted argument, or `null` when the
 * prompt cannot be carried safely in this shell (the caller types it instead).
 *
 * `null` also for: an empty prompt, one over MAX_LAUNCH_PROMPT, and one that
 * starts with `-` - the agent would parse it as an option, and a card titled
 * `--dangerously-skip-permissions` must not become one.
 */
export function withInitialPrompt(cmd: string, prompt: string, shell: LaunchShell): string | null {
    const base = cmd.trim()
    const p = cleanLine(prompt)
    if (!base || !p || p.length > MAX_LAUNCH_PROMPT || p.startsWith("-")) return null
    // A trailing backslash escapes the closing double quote for the C runtime's
    // argv parser on Windows, gluing the quote into the text.
    const endsInBackslash = p.endsWith("\\")
    switch (shell) {
        case "pwsh": {
            // Single quotes: no $ or backtick expansion inside. But `claude` is
            // often an npm `.cmd` shim, and PowerShell hands its argument to
            // cmd.exe - double-quoted only when it contains whitespace. So
            // cmd's rules apply to the text as well.
            if (endsInBackslash || CMD_ALWAYS.test(p)) return null
            if (!/\s/.test(p) && CMD_UNQUOTED.test(p)) return null
            return `${base} '${p.replace(PWSH_QUOTES, "'").replace(/'/g, "''")}'`
        }
        case "posix":
            return `${base} '${p.replace(/'/g, "'\\''")}'`
        case "cmd":
            if (endsInBackslash || CMD_ALWAYS.test(p) || CMD_UNQUOTED.test(p)) return null
            return `${base} "${p}"`
        default:
            return null
    }
}
