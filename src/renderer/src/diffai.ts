/**
 * Prompts for the "AI on the diff" actions in the change-review surface. Pure
 * so the prompt text is unit-testable; the store feeds the result to an agent.
 */
import { cleanText } from "../../shared/safeText"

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
 * The bytes to type for a prompt: one bracketed paste, then the single Enter
 * that submits it. Inside the brackets a newline is text, not Enter, so a diff
 * line cannot submit early. Relies on the agent having enabled bracketed paste
 * (DECSET 2004). `cleanText` (shared with board dispatch) strips ESC and every
 * other control, so the body cannot end the paste, and turns CR into LF.
 */
export function pasteThenSubmit(prompt: string): string {
    return "\x1b[200~" + cleanText(prompt) + "\x1b[201~\r"
}

export function diffPrompt(
    kind: DiffAiKind,
    diff: string,
    opts: { independent?: boolean } = {}
): string {
    const clean = cleanText(diff)
    const body = clean.trim() ? clean : "(no changes detected)"
    const intro =
        opts.independent && kind === "review" ? `${INDEPENDENT}\n\n${INTRO[kind]}` : INTRO[kind]
    return `${intro}\n\n\`\`\`diff\n${body}\n\`\`\``
}
