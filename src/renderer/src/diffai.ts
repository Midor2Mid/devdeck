/**
 * Prompts for the "AI on the diff" actions in the change-review surface. Pure
 * so the prompt text is unit-testable; the store feeds the result to an agent.
 */
export type DiffAiKind = "review" | "explain" | "commit" | "pr"

const INTRO: Record<DiffAiKind, string> = {
    review:
        "Review the following diff for correctness, bugs, edge cases, and clarity. " +
        "Be concise and cite file:line. Do not change anything yet - just report.",
    explain: "Explain what the following diff changes and why, as a short bulleted summary.",
    commit:
        "Write a single conventional-commit message (a concise subject line, then a short " +
        "body if useful) for the following diff. Output only the commit message.",
    pr:
        "Write a pull-request description in markdown with **## Summary**, **## Changes**, and " +
        "**## Testing** sections for the following diff. Output only the description."
}

/**
 * Prepended when the work is handed to a *different* agent than the one that
 * wrote it. An agent reviewing its own diff tends to defend it; one told plainly
 * that someone else wrote this, and not to assume it is right, reviews it as a
 * reviewer. Only added for `review` — it would be noise on commit/PR text.
 */
const INDEPENDENT =
    "These changes were written by a different agent, not by you. Review them " +
    "independently: do not assume they are correct, and say so plainly if the " +
    "approach itself is wrong rather than only commenting on details."

/**
 * The diff with line endings normalised to LF and every other control character
 * removed (C0, DEL and C1; only TAB and LF survive). The prompt is typed into a
 * live pty: an ESC in a changed file could close bracketed paste (`ESC[201~`)
 * and the rest would run as keystrokes, a `\x03` is a Ctrl-C, and a CR is
 * Enter. Stripping ESC leaves any escape sequence as inert text.
 */
export function sanitizeDiff(diff: string): string {
    // eslint-disable-next-line no-control-regex
    return diff.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "")
}

/**
 * The bytes to type for a prompt: one bracketed paste, then the single Enter
 * that submits it. Inside the brackets a newline is text, not Enter, so a diff
 * line cannot submit early. Relies on the agent having enabled bracketed paste
 * (DECSET 2004); the body is already free of ESC, so it cannot end the paste.
 */
export function pasteThenSubmit(prompt: string): string {
    return "\x1b[200~" + sanitizeDiff(prompt) + "\x1b[201~\r"
}

export function diffPrompt(
    kind: DiffAiKind,
    diff: string,
    opts: { independent?: boolean } = {}
): string {
    const clean = sanitizeDiff(diff)
    const body = clean.trim() ? clean : "(no changes detected)"
    const intro =
        opts.independent && kind === "review" ? `${INDEPENDENT}\n\n${INTRO[kind]}` : INTRO[kind]
    return `${intro}\n\n\`\`\`diff\n${body}\n\`\`\``
}
