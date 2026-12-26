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
            {/* The two most consequential controls on the page: a drag then
                spends sessions, or makes a folder. So each says what it does in
                plain sight, not in a tooltip. */}
            <label className="board-pref">
                <input
                    type="checkbox"
                    checked={prefs.autoStart}
                    aria-describedby="board-pref-auto-help"
                    onChange={(e) => setPref("autoStart", e.target.checked)}
                />
                <span className="board-pref-text">
                    Start agents when moved to Doing
                    <span id="board-pref-auto-help" className="board-pref-help">
                        Moving a new card to Doing starts an agent on it, with the same checks as Dispatch.
                        A card that already ran just moves. Agents use your own plan.
                    </span>
                </span>
            </label>
            {/* With the switch on and no preset a drop is refused and the card
                does not move; this makes that predictable. */}
            {prefs.autoStart && noAiAgents && (
                <span className="board-pref-hint">
                    No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.
                </span>
            )}
            <label className="board-pref">
                <input
                    type="checkbox"
                    checked={prefs.worktree}
                    aria-describedby="board-pref-wt-help"
                    onChange={(e) => setPref("worktree", e.target.checked)}
                />
                <span className="board-pref-text">
                    Give the agent its own worktree
                    <span id="board-pref-wt-help" className="board-pref-help">
                        Each dispatch makes a git worktree in a sibling folder, so agents don't share your checkout. Both switches are saved per project.
                    </span>
                </span>
            </label>
            {total && (
                <span className="board-cost-total" data-tip={total.tip}>
                    {total.text}
                </span>
            )}
        </div>
    )
}
