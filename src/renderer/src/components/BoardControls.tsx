import { useState } from "react"
import { boardPrefsSummary, type BoardPrefs } from "../board"
import { Icon } from "./Icon"

/**
 * The board's per-project switches, above the columns. Both off until asked
 * for, and saved per project.
 *
 * Native checkboxes: the system has no toggle grammar, and the checkmark is
 * the state's form. The worktree one used to say "worktree" and default on,
 * so every dispatch silently created a git worktree in a sibling folder.
 *
 * Folded by default: open, the two switches and their help were the biggest
 * thing on an empty board, forever. The summary line keeps their state - the
 * part that costs something - visible either way.
 */
export function BoardControls({
    prefs,
    noAiAgents,
    setPref,
    total,
    empty = false
}: {
    prefs: BoardPrefs
    noAiAgents: boolean
    /** No cards yet: the summary is a full sentence (boardPrefsSummary). */
    empty?: boolean
    setPref: (key: keyof BoardPrefs, value: boolean) => void
    /** Tokens + est. cost over the board's matched sessions; null hides it. */
    total?: { text: string; tip: string } | null
}): JSX.Element {
    const [open, setOpen] = useState(false)
    return (
        <div className="board-controls">
            <div className="board-pref-bar">
                <button
                    className="btn-min"
                    aria-expanded={open}
                    aria-controls="board-prefs"
                    onClick={() => setOpen((o) => !o)}
                >
                    <Icon name={open ? "chevronDown" : "chevronRight"} size={12} /> Dispatch settings
                </button>
                <span className="board-pref-summary">{boardPrefsSummary(prefs, noAiAgents, empty)}</span>
                {total && (
                    <span className="board-cost-total" data-tip={total.tip}>
                        {total.text}
                    </span>
                )}
            </div>
            {/* With the switch on and no preset a drop is refused and the card
                does not move; this makes that predictable. Outside the fold.
                Not on an empty board, whose sentence already says it. */}
            {prefs.autoStart && noAiAgents && !empty && (
                <span className="board-pref-hint">
                    No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.
                </span>
            )}
            {open && (
                <div id="board-prefs" className="board-pref-list">
                    {/* The two most consequential controls on the page: a drag
                        then spends sessions, or makes a folder. So each says
                        what it does in plain sight, not in a tooltip. */}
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
                                Each dispatch makes a git worktree in a sibling folder, so agents don't share your
                                checkout. Both switches are saved per project.
                            </span>
                        </span>
                    </label>
                </div>
            )}
        </div>
    )
}
