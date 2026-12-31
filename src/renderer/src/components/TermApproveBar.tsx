import { SHELL, useStore } from "../store"
import { useKeyStatus } from "../keyStatus"
import { collectLeaves, type LayoutNode } from "../layout"
import { promptFor } from "../missionTail"
import { ApproveButtons } from "./ApproveButtons"

/**
 * Approve / Deny for the Terminal view's active tab, while one of its panes
 * holds a parsed prompt. Mission's tile and the Live board offered the
 * answer; the pane that was actually asking - the one in front of you - had
 * none (ux 2027-01-06 #7). The same `ApproveButtons` as every other surface,
 * so the same `answerDecision` gate in main and the same 600 ms arm.
 *
 * The question itself is not repeated: the terminal directly below is
 * showing it. It rides in the row's accessible name and tip instead.
 */
export function TermApproveBar({ root }: { root: LayoutNode }): JSX.Element | null {
    // Stable slices; the per-pane prompt is derived below, outside any selector.
    const termAgents = useStore((s) => s.termAgents)
    const agentStatus = useStore((s) => s.agentStatus)
    const paneLabel = useStore((s) => s.paneLabel)
    const keyStatusOf = useKeyStatus()
    const asking = collectLeaves(root).flatMap((termId) => {
        const status = agentStatus[termId] ?? "idle"
        const prompt = promptFor({ termId, isAgent: !!termAgents[termId] && termAgents[termId] !== SHELL }, keyStatusOf({ termId, status }))
        return prompt ? [{ termId, prompt }] : []
    })
    if (asking.length === 0) return null
    return (
        <div className="term-approve-bar">
            {asking.map(({ termId, prompt }) => (
                <div
                    key={termId + prompt.decisionId}
                    className="term-approve"
                    role="group"
                    aria-label={`${paneLabel(termId)} asks: ${prompt.question}`}
                    data-tip={prompt.question}
                >
                    <span className="term-approve-who">
                        <span className="term-approve-mark" aria-hidden="true">●</span>
                        {paneLabel(termId)} is asking
                    </span>
                    <ApproveButtons termId={termId} prompt={prompt} slot="terminal" className="ov-approve-row" />
                </div>
            ))}
        </div>
    )
}
