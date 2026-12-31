/**
 * Sessions whose agent main has reported gone: an Approve or Deny was refused
 * with "the agent has exited" (main's `agentStillThere`), keyed by terminal,
 * holding the id of the decision that was refused.
 *
 * Why the renderer has to remember it. Main retires the refused decision, so
 * the prompt disappears, and the shell that hosted the agent is still alive -
 * so the session fell through to the idle-shell reading: WAITING with a Reply
 * box, "1 waiting for you" on the strip, "1 wants you" on the deck. The toast
 * had just said the agent was gone; every surface under it said the opposite.
 * With this recorded the tile says AGENT EXITED (quiet), the dot reads not
 * running, and no count includes it (tileState `agentGone`).
 *
 * Recorded only on "exited" - main's probe saw a bare shell. A probe that could
 * not tell ("unverified": a WSL pane, a timeout) refuses without recording
 * anything, because the agent may well be asking.
 *
 * It ends on the facts that can refute it: a different decision appearing for
 * the same terminal (an agent is asking again), the user typing into the pane
 * (they may have started one), a hook fact from the pane's agent, or main
 * typing into it after seeing the agent alive. The Browser's refusal records
 * the decision on screen when there is one, and "" when there is none; main
 * retired that decision on "gone", so any decision published later is new. Pure maps in and out; the same object back
 * when nothing changed, so a no-op set stays a no-op render.
 */

export type AgentGone = Readonly<Record<string, string>>

/** Record the refusal of `decisionId` on `termId`. */
export function recordGone(m: AgentGone, termId: string, decisionId: string): AgentGone {
    if (m[termId] === decisionId) return m
    return { ...m, [termId]: decisionId }
}

/** Forget `termId` - typed into, closed or restarted. */
export function forgetGone(m: AgentGone, termId: string): AgentGone {
    if (!(termId in m)) return m
    const next = { ...m }
    delete next[termId]
    return next
}

/**
 * Drop every entry whose terminal now holds a DIFFERENT decision: a prompt
 * minted after the refusal belongs to an agent that is there. The refused
 * decision itself (main may re-publish it once before retiring it) does not
 * end the record.
 */
export function pruneGone(m: AgentGone, snapshot: Readonly<Record<string, { id: string }>>): AgentGone {
    let next: Record<string, string> | null = null
    for (const [termId, refused] of Object.entries(m)) {
        const d = snapshot[termId]
        if (d && d.id !== refused) {
            next ??= { ...m }
            delete next[termId]
        }
    }
    return next ?? m
}

/** Why the renderer will not even ask main to type page text into a pane. */
export type AgentSendBlock = "gone" | "not-agent"

/**
 * The renderer's early refusal for text typed into an agent: the pane must be
 * an agent's, still on a tab, with a process (not held), and not reported
 * gone. Main re-checks with a live probe; this only spares the round trip and
 * says why. Pure.
 */
export function agentSendBlock(f: { inTab: boolean; isAgent: boolean; held: boolean; gone: boolean }): AgentSendBlock | null {
    if (!f.inTab || f.held || f.gone) return "gone"
    if (!f.isAgent) return "not-agent"
    return null
}
