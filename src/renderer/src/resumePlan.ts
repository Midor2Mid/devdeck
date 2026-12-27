/**
 * Which conversation a restored agent pane should launch into.
 *
 * Three rules, strongest first, and the third is a refusal. This mirrors
 * `attribute()` in `main/attention.ts` on purpose: that function answers "which
 * pane does this hook belong to" and this one answers "which conversation does
 * this pane belong to", and both are addressing questions where a confident
 * wrong answer is worse than a question.
 *
 * The uniqueness proof is over PANES, not transcripts. A pane is the thing that
 * can collide: if no other unbound pane is claiming this directory, there is
 * nobody to steal a conversation from, and the newest transcript is the same
 * target `claude --continue` would have picked — except named, shown, and
 * resumed by id rather than by recency. Requiring a unique transcript instead
 * would be a rule that never fires; every real project accumulates dozens.
 *
 * Something OUTSIDE DevDeck can hold a conversation too — a `claude --resume`
 * in another terminal. A transcript written since launch that no pane claims
 * is that trace (spec A2). It only ever turns an automatic resume into a
 * question; it never causes one.
 *
 * Pure: no IPC, no React, no filesystem. The caller gathers the facts.
 */

/** One agent pane sharing this working directory. */
export interface PaneFacts {
    termId: string
    /**
     * The conversation this pane holds: the one DevDeck recorded from an exact
     * hook match, or else the one it resumed earlier in this run.
     */
    boundSessionId?: string
}

/** One transcript in this directory, as the decision needs it. */
export interface TranscriptFacts {
    sessionId: string
    /** Modified after DevDeck started (main computes it). Absent = false. */
    writtenSinceLaunch?: boolean
}

/** A conversation already open in another DevDeck pane — reached, never reopened (A1). */
export interface ClaimedConversation {
    sessionId: string
    termId: string
}

/** `unrecorded`: a permission-bypassing preset, and the conversation would only be inferred. */
export type HoldReason = "ambiguous" | "no-transcripts" | "no-support" | "in-use-elsewhere" | "unrecorded"

export type ResumePlan =
    /** DevDeck knows this pane's conversation. Resume it silently. */
    | { kind: "exact"; sessionId: string }
    /** Nobody else can claim this directory, so this is the honest inference. Say so. */
    | { kind: "sole-claimant"; sessionId: string }
    /** Cannot be proven. Ask. `claimed` is what the card offers to go to instead. */
    | { kind: "hold"; reason: HoldReason; candidates: string[]; claimed: ClaimedConversation[] }

export function planResume(args: {
    termId: string
    /** Whether this pane's preset has a `{id}` template at all. */
    canResumeById: boolean
    /** Every AGENT pane whose cwd is this one, including this pane. */
    panesInCwd: PaneFacts[]
    /** The transcripts in this cwd, NEWEST FIRST. */
    transcripts: TranscriptFacts[]
    /**
     * The preset bypasses permission prompts. Then only a conversation DevDeck
     * recorded for this pane resumes by itself: an inferred one may have been
     * started with prompts on (another terminal, plain `claude`), and resuming
     * it here would silently drop them. The user picks instead.
     */
    unsafe?: boolean
}): ResumePlan {
    const { termId, canResumeById, panesInCwd, transcripts, unsafe } = args
    const hold = (reason: HoldReason, candidates: string[], claimed: ClaimedConversation[]): ResumePlan => ({
        kind: "hold",
        reason,
        candidates,
        claimed
    })

    // A preset with no template cannot resume anything by id, and offering a
    // candidate list we could not act on would be a control for a thing that
    // does not exist.
    if (!canResumeById) return hold("no-support", [], [])

    const busy = new Set(transcripts.filter((t) => t.writtenSinceLaunch).map((t) => t.sessionId))
    const claimed: ClaimedConversation[] = panesInCwd
        .filter((p) => p.termId !== termId && p.boundSessionId)
        .map((p) => ({ sessionId: p.boundSessionId as string, termId: p.termId }))

    const claimedIds = new Set(claimed.map((c) => c.sessionId))
    const me = panesInCwd.find((p) => p.termId === termId)
    if (me?.boundSessionId) {
        const ownId = me.boundSessionId
        // Another pane is bound to this same conversation, so both would resume it
        // and open it twice — the collision this feature exists to remove. That is
        // a stronger reason to ask than a busy transcript, so it is checked first.
        // The duplicate is dropped from `claimed`: that pane is held too, so neither
        // card may send the user to it. The user's pick decides.
        if (panesInCwd.some((p) => p.termId !== termId && p.boundSessionId === ownId)) {
            const others = transcripts
                .map((t) => t.sessionId)
                .filter((id) => id !== ownId && !claimedIds.has(id))
            return hold("ambiguous", [ownId, ...others], claimed.filter((c) => c.sessionId !== ownId))
        }
        // Known, but something else is writing it right now. Resuming would open
        // one conversation in two places — the collision this feature exists to
        // remove — so name it and ask.
        if (busy.has(ownId)) return hold("in-use-elsewhere", [ownId], claimed)
        return { kind: "exact", sessionId: ownId }
    }

    const unclaimed = transcripts.map((t) => t.sessionId).filter((id) => !claimedIds.has(id))
    if (unclaimed.length === 0) return hold("no-transcripts", [], claimed)

    // This pane is unbound by definition (the `exact` branch returned). Count the
    // others, and include this pane whether or not the caller listed it.
    const otherUnbound = panesInCwd.filter((p) => p.termId !== termId && !p.boundSessionId).length
    if (otherUnbound > 0) return hold("ambiguous", unclaimed, claimed)

    // Sole claimant — unless the newest is busy. Do not fall through to the next
    // one: "the most recent conversation here" would then be untrue, and this
    // pane's own conversation is as likely as not the one now open elsewhere.
    if (busy.has(unclaimed[0])) return hold("in-use-elsewhere", unclaimed, claimed)
    if (unsafe) return hold("unrecorded", unclaimed, claimed)
    return { kind: "sole-claimant", sessionId: unclaimed[0] }
}

/**
 * The pane, other than `termId`, that resumed `sessionId` in this run (the
 * store's `resumedThisRun`: termId -> sessionId), or undefined.
 *
 * A plan's candidates are frozen when it is made, so a conversation another
 * card picks afterwards is visible only through this (spec A1). Pure, so the
 * card and the click-time re-check share one answer.
 */
export function heldByOther(
    resumedThisRun: Record<string, string>,
    termId: string,
    sessionId: string
): string | undefined {
    return Object.keys(resumedThisRun).find((t) => t !== termId && resumedThisRun[t] === sessionId)
}
