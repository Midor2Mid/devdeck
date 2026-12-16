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
 * prompt this module cannot carry with certainty is refused (`null`). The
 * caller then starts the agent without it and says so; it does not type it.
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
 * Characters cmd.exe acts on, and the fullwidth look-alike each becomes on a
 * Windows shell. `%` and `!` expand even inside double quotes and `"` ends the
 * quoting; the rest act only outside quotes. Mapped rather than refused (R2):
 * "Fix the Save button!" is an ordinary card, and refusing it sent a known CLI
 * back to the typed path, which cannot see a late trust dialog. The agent reads
 * the look-alike as the same punctuation; the card itself is unchanged.
 *
 * Safe only while every program in the launch chain (pty → shell → .cmd shim →
 * node/claude.exe) reads its command line as Unicode. An ANSI-codepage reader
 * would "best fit" these back to real ASCII metacharacters (the WorstFit class),
 * so a new launcher that uses the A-APIs must not reuse this mapping (review R4).
 */
const CMD_LOOKALIKE: Record<string, string> = {
    '"': "＂",
    "%": "％",
    "!": "！",
    "^": "＾",
    "&": "＆",
    "|": "｜",
    "<": "＜",
    ">": "＞",
    "(": "（",
    ")": "）"
}
const lookalike = (p: string, chars: RegExp): string =>
    p
        .replace(chars, (c) => CMD_LOOKALIKE[c])
        // A trailing backslash escapes the closing double quote for the C
        // runtime's argv parser on Windows, gluing the quote into the text.
        .replace(/\\$/, "＼")

/**
 * PowerShell's own single-quote characters: the three typographic ones end a
 * single-quoted string exactly like `'` does, so a title with a curly
 * apostrophe could close the quote. Folded to `'` before doubling.
 */
const PWSH_QUOTES = /[‘’‚‛]/g

/**
 * A board card's launch prompt. The prefix guarantees several words and no
 * leading dash, so a card titled "update" or "-p x" is a prompt, never the
 * agent's subcommand or option (R1).
 */
export function cardLaunchPrompt(title: string): string {
    return `Task: ${cleanLine(title)}`
}

/**
 * `cmd` with `prompt` appended as one quoted argument, or `null` when the
 * prompt cannot be carried safely in this shell.
 *
 * `null` for: an unknown shell, an empty prompt, one over MAX_LAUNCH_PROMPT, and
 * one that is a single word or starts with `-`. Those last two are argv the CLI
 * may read as a subcommand (`claude update`, `codex logout`) or an option, which
 * no quoting prevents; callers with a title use `cardLaunchPrompt`.
 */
export function withInitialPrompt(cmd: string, prompt: string, shell: LaunchShell): string | null {
    const base = cmd.trim()
    const p = cleanLine(prompt)
    if (!base || !p || p.length > MAX_LAUNCH_PROMPT) return null
    if (!/\s/.test(p) || p.startsWith("-")) return null
    switch (shell) {
        case "pwsh": {
            // Single quotes: no $ or backtick expansion inside. But `claude` is
            // often an npm `.cmd` shim, and PowerShell hands its argument to
            // cmd.exe in double quotes (the prompt always has whitespace), so
            // what cmd expands even inside quotes is mapped too.
            const safe = lookalike(p, /["%!]/g)
            return `${base} '${safe.replace(PWSH_QUOTES, "'").replace(/'/g, "''")}'`
        }
        case "posix":
            return `${base} '${p.replace(/'/g, "'\\''")}'`
        case "cmd":
            return `${base} "${lookalike(p, /["%!^&|<>()]/g)}"`
        default:
            return null
    }
}
