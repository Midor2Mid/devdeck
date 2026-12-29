import { useRef } from "react"
import { useStore } from "../store"
import type { DecisionPrompt } from "../missionTail"

/**
 * How long freshly shown Approve / Deny buttons ignore clicks. Mission and the
 * Live board re-sort their tiles, so the tile (or question) under the pointer
 * can change between aim and click. Main still refuses an answer to a screen
 * that moved on (answerDecision); this keeps a click aimed at the old tile from
 * answering the new one's live question at all.
 */
export const APPROVE_ARM_MS = 600

/**
 * The one pair of Approve / Deny buttons every surface renders. Re-armed when
 * the session, its decision or the tile's position (`slot`, any string that
 * changes when the tile moves - include the group for grouped lists) changes.
 * Mounted only while the live buttons show, so coming back after the "sent"
 * row is a fresh mount and re-arms too.
 */
export function ApproveButtons({
    termId,
    prompt,
    slot,
    className
}: {
    termId: string
    prompt: DecisionPrompt
    slot: string
    className?: string
}): JSX.Element {
    const respond = useStore((s) => s.respondApproval)
    const showing = `${termId}|${prompt.decisionId}|${slot}`
    const shownAt = useRef(Date.now())
    const lastShowing = useRef(showing)
    if (lastShowing.current !== showing) {
        lastShowing.current = showing
        shownAt.current = Date.now()
    }
    const answer = (keys: string): void => {
        if (Date.now() - shownAt.current < APPROVE_ARM_MS) return
        void respond(termId, keys, prompt.decisionId)
    }
    const buttons = (
        <>
            <button className="ov-approve-yes" onClick={() => answer(prompt.approve)} data-tip="Send Yes to the agent">
                ✓ Approve
            </button>
            <button className="ov-approve-no" onClick={() => answer(prompt.deny)} data-tip="Reject this action">
                ✕ Deny
            </button>
        </>
    )
    return className ? <div className={className}>{buttons}</div> : buttons
}
