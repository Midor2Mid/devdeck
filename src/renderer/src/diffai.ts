/**
 * Prompts for the "AI on the diff" actions in the change-review surface. Pure
 * so the prompt text is unit-testable; the store feeds the result to an agent.
 */
import { cleanLine, cleanText } from "../../shared/safeText"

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

function introFor(kind: DiffAiKind, opts: { independent?: boolean }): string {
    return opts.independent && kind === "review" ? `${INDEPENDENT}\n\n${INTRO[kind]}` : INTRO[kind]
}

/**
 * The same request with no diff in it: the agent runs `git diff HEAD` itself,
 * as the review lenses do. Used when the pane cannot be shown to bracket a
 * paste, so no repository text is ever typed into it.
 */
export function diffFallbackPrompt(kind: DiffAiKind, opts: { independent?: boolean } = {}): string {
    // One line: the independent-review intro has a blank line in it, and in a
    // line-mode reader each newline would be its own submit.
    return cleanLine(
        introFor(kind, opts).replace(
            "the following diff",
            "the uncommitted changes in this repository (run `git diff HEAD` to see them)"
        )
    )
}

/**
 * The bytes to type into the agent's pty. The diff goes in only as a bracketed
 * paste, and only when the pane has actually seen the app turn bracketed paste
 * on (`true`). `false` (it did not) and `undefined` (pane not mounted, so we
 * cannot know) both take the diff-free prompt: in a line-mode reader every LF
 * of a diff would submit a line.
 */
export function diffDelivery(
    kind: DiffAiKind,
    diff: string,
    opts: { independent?: boolean },
    bracketedPaste: boolean | undefined
): string {
    if (bracketedPaste === true) return pasteThenSubmit(diffPrompt(kind, diff, opts))
    return diffFallbackPrompt(kind, opts) + "\r"
}

export function diffPrompt(
    kind: DiffAiKind,
    diff: string,
    opts: { independent?: boolean } = {}
): string {
    const clean = cleanText(diff)
    const body = clean.trim() ? clean : "(no changes detected)"
    const intro = introFor(kind, opts)
    return `${intro}\n\n\`\`\`diff\n${body}\n\`\`\``
}
