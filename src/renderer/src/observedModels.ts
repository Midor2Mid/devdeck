import { useEffect } from "react"
import { create } from "zustand"
import { shortModel } from "../../shared/observedModel"
import { isClaudeCommand } from "../../shared/hookLaunch"

/**
 * The model each pane's process actually ran, as main read it off the bound
 * transcript (see main/observedModel.ts). Its own store, like folderStates: a
 * poll writing into the app store would re-render everything subscribed to it.
 *
 * Three states per pane, and they render three ways (see `modelWords`):
 *  - absent: not asked yet this run
 *  - null:   asked, and nothing has reported a model since the process started
 *  - string: the id the API answered with
 */
interface ObservedModelsState {
    byTerm: Record<string, string | null>
    set: (termId: string, model: string | null) => void
}

export const useObservedModels = create<ObservedModelsState>((set) => ({
    byTerm: {},
    set: (termId, model) =>
        set((s) => (s.byTerm[termId] === model ? s : { byTerm: { ...s.byTerm, [termId]: model } }))
}))

/** Deck key and Mission tile both ask about the same pane; one read serves both. */
const MIN_GAP_MS = 5_000
/** A turn can switch model with `/model`; re-read while the surface is shown. */
const POLL_MS = 60_000
const lastAsked = new Map<string, number>()
const inFlight = new Set<string>()

/**
 * Ask main for one pane's model, at most once per MIN_GAP_MS. A failed IPC
 * leaves the previous answer alone rather than writing null: "we could not ask
 * this time" is not "nothing was reported".
 */
export function refreshObservedModel(termId: string, now = Date.now()): void {
    if (inFlight.has(termId)) return
    const prev = lastAsked.get(termId)
    if (prev !== undefined && now - prev < MIN_GAP_MS) return
    lastAsked.set(termId, now)
    inFlight.add(termId)
    window.api.agentSessions
        .model(termId)
        .then((m) => useObservedModels.getState().set(termId, typeof m === "string" ? m : null))
        .catch(() => void 0)
        .finally(() => inFlight.delete(termId))
}

/** Test seam: forget the throttle. */
export function __resetObservedModelsForTest(): void {
    lastAsked.clear()
    inFlight.clear()
    useObservedModels.setState({ byTerm: {} })
}

/**
 * Keep one pane's observed model fresh while a surface shows it: on mount, when
 * its status changes (a finished turn is when a new row lands), and on a slow
 * poll. `enabled` false (not a Claude pane) asks nothing.
 */
export function useObservedModel(termId: string, status: string, enabled: boolean): string | null | undefined {
    const model = useObservedModels((s) => s.byTerm[termId])
    useEffect(() => {
        if (!enabled) return
        refreshObservedModel(termId)
        const t = setInterval(() => refreshObservedModel(termId), POLL_MS)
        return () => clearInterval(t)
    }, [termId, status, enabled])
    return enabled ? model : undefined
}

/**
 * The words for a pane's model. `undefined` (never asked) says nothing at all -
 * a placeholder there would flash on every mount - while null says so plainly.
 * The preset's requested model never appears here: it is a request, not a fact.
 */
export function modelWords(model: string | null | undefined): string {
    if (model === undefined) return ""
    if (model === null) return "model not reported yet"
    return shortModel(model)
}

/** The same three states as one tooltip line: `model · opus-4-8`. */
export function modelTipLine(model: string | null | undefined): string {
    return typeof model === "string" ? `model · ${modelWords(model)}` : modelWords(model)
}

/**
 * Whether DevDeck can read this session's model at all: only Claude Code's
 * transcripts are read, so for any other CLI the honest display is nothing,
 * not a "not reported yet" that would never change.
 */
export function readsModel(agents: Array<{ id: string; command: string }>, agentId: string): boolean {
    const preset = agents.find((a) => a.id === agentId)
    return !!preset && isClaudeCommand(preset.command)
}
