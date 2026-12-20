import { useEffect } from "react"
import { create } from "zustand"
import { shortModel } from "../../shared/observedModel"
import { isClaudeCommand } from "../../shared/hookLaunch"
import type { ObservedModel } from "../../shared/observedModel"

/**
 * The model each pane's process actually ran, as main read it off the pane's
 * transcript (see main/observedModel.ts). Its own store, like folderStates: a
 * poll writing into the app store would re-render everything subscribed to it.
 *
 * Per pane: absent = not asked since this process started; otherwise main's
 * `ObservedModel`, whose states each render differently (see `modelTipLine`).
 */
interface ObservedModelsState {
    byTerm: Record<string, ObservedModel>
    set: (termId: string, v: ObservedModel) => void
    forget: (termId: string) => void
}

function same(a: ObservedModel | undefined, b: ObservedModel): boolean {
    return !!a && a.model === b.model && a.spawnedAt === b.spawnedAt && a.unbound === b.unbound
}

export const useObservedModels = create<ObservedModelsState>((set) => ({
    byTerm: {},
    set: (termId, v) => set((s) => (same(s.byTerm[termId], v) ? s : { byTerm: { ...s.byTerm, [termId]: v } })),
    forget: (termId) =>
        set((s) => {
            if (!(termId in s.byTerm)) return s
            const byTerm = { ...s.byTerm }
            delete byTerm[termId]
            return { byTerm }
        })
}))

/** Deck key and Mission tile both ask about the same pane; one read serves both. */
const MIN_GAP_MS = 5_000
/** A turn can switch model with `/model`; Mission re-reads while it is on screen. */
const POLL_MS = 60_000
const lastAsked = new Map<string, number>()
/**
 * Bumped by `forgetObservedModel`. An answer is stored only if no forget came
 * between its ask and its arrival: an ask in flight across a respawn describes
 * the process that just died.
 */
const generation = new Map<string, number>()

/**
 * Ask main for one pane's model, at most once per MIN_GAP_MS. A failed IPC
 * leaves the previous answer alone: "we could not ask" is not "nothing reported".
 */
export function refreshObservedModel(termId: string, resumedId?: string, now = Date.now()): void {
    const prev = lastAsked.get(termId)
    if (prev !== undefined && now - prev < MIN_GAP_MS) return
    lastAsked.set(termId, now)
    const gen = generation.get(termId) ?? 0
    window.api.agentSessions
        .model(termId, resumedId)
        .then((v) => {
            if ((generation.get(termId) ?? 0) !== gen || !v || typeof v !== "object") return
            useObservedModels.getState().set(termId, v)
        })
        .catch(() => void 0)
}

/**
 * The pane is (re)spawning: whatever was read belongs to the previous process.
 * Drops the answer, the throttle and any answer still in flight, so the new
 * run's first check is not swallowed by the old run's last one.
 */
export function forgetObservedModel(termId: string): void {
    generation.set(termId, (generation.get(termId) ?? 0) + 1)
    lastAsked.delete(termId)
    useObservedModels.getState().forget(termId)
}

/** Test seam: forget the throttle. */
export function __resetObservedModelsForTest(): void {
    lastAsked.clear()
    generation.clear()
    useObservedModels.setState({ byTerm: {} })
}

/**
 * Subscribe to one pane's observed model. With `poll` (Mission, a surface that
 * is on screen) it is asked on mount, on status change and every POLL_MS;
 * without it (the deck key's tooltip) nothing is asked here - the caller asks
 * on hover. `enabled` false (not a Claude pane) returns nothing.
 */
export function useObservedModel(
    termId: string,
    opts: { enabled: boolean; poll: boolean; status: string; resumedId?: string }
): ObservedModel | undefined {
    const v = useObservedModels((s) => s.byTerm[termId])
    const { enabled, poll, status, resumedId } = opts
    useEffect(() => {
        if (!enabled || !poll) return
        refreshObservedModel(termId, resumedId)
        const t = setInterval(() => refreshObservedModel(termId, resumedId), POLL_MS)
        return () => clearInterval(t)
    }, [termId, status, enabled, poll, resumedId])
    return enabled ? v : undefined
}

/** The model as a person reads it, or "" when there is none to state. */
export function modelWords(v: ObservedModel | undefined): string {
    return typeof v?.model === "string" ? shortModel(v.model) : ""
}

/**
 * One tooltip line for every state, saying why when there is no model:
 *  - never asked: nothing (a placeholder would flash on every hover)
 *  - signals off: DevDeck cannot tell which transcript is this session's, and
 *    never will until panes report their own state - so not "yet"
 *  - otherwise: not reported yet (it will be once the agent answers)
 * The preset's requested model never appears: it is a request, not a fact.
 */
export function modelTipLine(v: ObservedModel | undefined): string {
    if (!v) return ""
    if (typeof v.model === "string") return `model · ${shortModel(v.model)}`
    if (v.unbound === "signals-off")
        return "model not visible: DevDeck can tell which transcript is this session's only when Claude panes report their own state (Settings → MCP, then a new session)"
    return "model not reported yet"
}

/**
 * Whether DevDeck can read this session's model at all: only Claude Code's
 * transcripts are read, so for any other CLI the honest display is nothing.
 */
export function readsModel(agents: Array<{ id: string; command: string }>, agentId: string): boolean {
    const preset = agents.find((a) => a.id === agentId)
    return !!preset && isClaudeCommand(preset.command)
}
