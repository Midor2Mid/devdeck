import { SHELL, useStore } from "../store"
import { useKeyStatus } from "../keyStatus"
import { collectLeaves, type LayoutNode } from "../layout"
import { getFullTail, promptFor, questionInTail } from "../missionTail"
import { ApproveButtons } from "./ApproveButtons"

/**
 * Approve / Deny for the Terminal view's active tab, while one of its panes
 * holds a parsed prompt. Mission's tile and the Live board offered the
 * answer; the pane that was actually asking - the one in front of you - had
 * none (ux 2027-01-06 #7). The same `ApproveButtons` as every other surface,
 * so the same `answerDecision` gate in main and the same 600 ms arm.
 *
 * The question is not repeated when the one asking pane is on screen below AND
 * its tail shows the question (`questionInTail`, the Cards rule): it rides in
 * the row's name and tip. It IS printed when several panes are asking (which
 * row answers which question must be readable), when zoom hides the asking
 * pane, or when the question is not in the pane's tail (an alternate-screen
 * agent, a parser question not on screen).
 *
 * The strip overlays the top of the terminal stage instead of taking a row
 * above it: a row resized the pty (SIGWINCH) as the prompt appeared and again
 * as it was answered, and an agent TUI redrew the very question being read.
 *
 * Each row's arm is keyed on its position (`slot`): when a row above goes,
 * the rows shift under the pointer, and a shifted row must re-arm rather than
 * take a click aimed at its neighbour.
 */
export function TermApproveBar({ root, zoomedPane }: { root: LayoutNode; zoomedPane?: string }): JSX.Element | null {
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
            {asking.map(({ termId, prompt }, i) => {
                const showQuestion =
                    asking.length > 1 ||
                    (!!zoomedPane && zoomedPane !== termId) ||
                    !questionInTail(getFullTail(termId, 8), prompt.question)
                return (
                <div
                    key={termId + prompt.decisionId}
                    className="term-approve"
                    role="group"
                    aria-label={`${paneLabel(termId)} asks: ${prompt.question}`}
                    data-tip={prompt.question}
                >
                    <span className="term-approve-who">
                        <span className="term-approve-mark" aria-hidden="true">●</span>
                        {showQuestion ? `${paneLabel(termId)}: ${prompt.question}` : `${paneLabel(termId)} is asking`}
                    </span>
                    <ApproveButtons termId={termId} prompt={prompt} slot={`terminal:${i}`} className="ov-approve-row" />
                </div>
                )
            })}
        </div>
    )
}
