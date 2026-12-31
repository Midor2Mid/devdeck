import { useEffect, useRef, useState } from "react"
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
 *
 * The arm is shown in form, not only enforced: until it ends both buttons
 * carry aria-disabled and the dimmed disabled look. In the Terminal view the
 * row appears under the user's eye the instant the prompt is parsed, and a
 * quick click on live-looking buttons that does nothing and says nothing
 * reads as broken (ux review 0.27.5 #7). One timer re-render per arm.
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
    // Which `showing` the arm has ended for. The click check below reads the
    // ref (exact to the millisecond); this only draws it.
    const [armedFor, setArmedFor] = useState<string | null>(null)
    useEffect(() => {
        const left = APPROVE_ARM_MS - (Date.now() - shownAt.current)
        if (left <= 0) {
            setArmedFor(showing)
            return
        }
        const t = setTimeout(() => setArmedFor(showing), left)
        return () => clearTimeout(t)
    }, [showing])
    const arming = armedFor !== showing
    const answer = (keys: string): void => {
        if (Date.now() - shownAt.current < APPROVE_ARM_MS) return
        void respond(termId, keys, prompt.decisionId)
    }
    const buttons = (
        <>
            <button
                className="ov-approve-yes"
                aria-disabled={arming || undefined}
                onClick={() => answer(prompt.approve)}
                data-tip={arming ? "Just appeared - ready in a moment" : "Send Yes to the agent"}
            >
                ✓ Approve
            </button>
            <button
                className="ov-approve-no"
                aria-disabled={arming || undefined}
                onClick={() => answer(prompt.deny)}
                data-tip={arming ? "Just appeared - ready in a moment" : "Reject this action"}
            >
                ✕ Deny
            </button>
        </>
    )
    return className ? <div className={className}>{buttons}</div> : buttons
}
