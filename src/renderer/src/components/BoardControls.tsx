import type { BoardPrefs } from "../board"

/**
 * The board's per-project switches, above the columns. Both off until asked
 * for, and saved per project.
 *
 * Native checkboxes: the system has no toggle grammar, and the checkmark is
 * the state's form. The worktree one used to say "worktree" and default on,
 * so every dispatch silently created a git worktree in a sibling folder.
 */
export function BoardControls({
    prefs,
    noAiAgents,
    setPref,
    total
}: {
    prefs: BoardPrefs
    noAiAgents: boolean
    setPref: (key: keyof BoardPrefs, value: boolean) => void
    /** Tokens + est. cost over the board's matched sessions; null hides it. */
    total?: { text: string; tip: string } | null
}): JSX.Element {
    return (
        <div className="board-controls">
            <label
                className="board-pref"
                data-tip="Moving a card that has never run into Doing dispatches it, with the same agent and confirmations as Dispatch. A card that already ran only moves. Saved for this project."
            >
                <input
                    type="checkbox"
                    checked={prefs.autoStart}
                    onChange={(e) => setPref("autoStart", e.target.checked)}
                />
                Start agents when moved to Doing
            </label>
            {/* With the switch on and no preset a drop is refused and the card
                does not move; this makes that predictable. */}
            {prefs.autoStart && noAiAgents && (
                <span className="board-pref-hint">
                    No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.
                </span>
            )}
            <label
                className="board-pref"
                data-tip="Each dispatch creates a git worktree in a sibling folder and runs the agent there. Saved for this project."
            >
                <input
                    type="checkbox"
                    checked={prefs.worktree}
                    onChange={(e) => setPref("worktree", e.target.checked)}
                />
                Give the agent its own worktree
            </label>
            {total && (
                <span className="board-cost-total" data-tip={total.tip}>
                    {total.text}
                </span>
            )}
        </div>
    )
}
