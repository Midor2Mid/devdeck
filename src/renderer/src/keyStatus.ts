import { useCallback } from "react"
import { deckKeyStatus, type DeckKeyStatus } from "./deck"
import { useStore, type AgentStatus } from "./store"
import { exitCodeOf } from "./termExit"
import { hasDecision } from "./missionTail"

/**
 * What a session IS, for the surface about to say something about it.
 *
 * Takes anything with a termId and the store's status for it - a session, or a
 * `{ termId, status }` pair assembled from `agentStatus` - so a tab, a pane, a
 * card, a row and a palette entry all ask the one question the same way.
 */
export type KeyStatusOf = (s: { termId: string; status: AgentStatus }) => DeckKeyStatus

/**
 * The ONE place a renderer surface turns a session into a status it may paint.
 *
 * `deckKeyStatus` was already the single derivation, but every consumer reached
 * it by writing the same three-fact call itself - subscribe to `paneHold`, read
 * `exitCodeOf`, pass `s.status` - and eleven surfaces did not write it at all.
 * They painted `s.status`, which is what the agent last DID and outlives the
 * process that did it: a restored or exited session went on wearing `idle`, the
 * resting form of a LIVE agent, on the deck, in Overview, on the tab strip, in
 * a Mission tile, on a board card, in the palette's ranking and inside the
 * composer's target list, where it was still selectable as a send target.
 *
 * So the call pattern itself is what lives here now. A surface asks
 * `keyStatusOf(session)` and cannot answer "is there a process behind this" for
 * itself - which is the question this app has already answered five different
 * ways in five different places.
 *
 * Two facts, one reactive and one not, and that asymmetry is the reason this is
 * a hook rather than a plain function:
 *   - `paneHold` is store state. A pty exit stamps it ("restart") and a
 *     workspace restore fills it ("resume"), so subscribing to that slice is
 *     what repaints a surface whose process went away. It is a stable slice
 *     reference between changes, which is what lets the returned callback keep
 *     its identity and sit safely in a `useMemo` dependency list - a selector
 *     that built a fresh object or array per render is the loop neither the
 *     build nor the typecheck catches.
 *   - `exitCodeOf` is a module Map (termExit) with no subscription of its own.
 *     It does not need one: the same exit that records a code also stamps
 *     `paneHold`, so the repaint above covers both.
 */
export function useKeyStatus(): KeyStatusOf {
    const paneHold = useStore((s) => s.paneHold)
    // A number, so a stable selector. Its change is what repaints a surface
    // when main mints or withdraws a decision (see `keyStatusFor`).
    const decisionEpoch = useStore((s) => s.decisionEpoch)
    // The stored map itself (a stable reference between changes).
    const agentGone = useStore((s) => s.agentGone)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return useCallback((s) => keyStatusFor(s, paneHold), [paneHold, decisionEpoch, agentGone])
}

/**
 * The same answer outside a component: for the snapshot main forwards to a
 * paired phone (remoteSessions.ts), which is built in an effect, not a render.
 * The hook above calls this, so there is still one call of `deckKeyStatus` in
 * the renderer (tests/signalSites.test.ts pins it). `exitOf` is injectable for
 * tests; everything real passes nothing and gets `exitCodeOf`.
 */
export function keyStatusFor(
    s: { termId: string; status: AgentStatus },
    paneHold: Readonly<Record<string, "resume" | "restart">>,
    exitOf: (termId: string) => number | undefined = exitCodeOf,
    decided: (termId: string) => boolean = hasDecision,
    gone: (termId: string) => boolean = (id) => id in useStore.getState().agentGone
): DeckKeyStatus {
    // Main refused an answer because the agent has exited: the dot says what
    // the tile says (AGENT EXITED), and `promptFor` - gated on this status -
    // stops relaying the dead agent's last question.
    if (gone(s.termId)) return "not-running"
    const status = deckKeyStatus(s.status, exitOf(s.termId), paneHold[s.termId])
    // A live agent that finished a turn on a question main has parsed (a
    // numbered menu, a y/n) IS asking: the tile's chip already said NEEDS YOU
    // with Approve / Deny, while the dot 20px left of it, the deck key, the
    // tab and the strip all said `waiting` (ux 2026-12-30 #1). Only `waiting`
    // is raised - main mints decisions for `waiting` and `attention` alone,
    // and a dead session cannot be asking (`deckKeyStatus` ran first).
    return status === "waiting" && decided(s.termId) ? "attention" : status
}
