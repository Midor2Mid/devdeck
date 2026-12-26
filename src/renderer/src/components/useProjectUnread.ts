import { useStore } from "../store"

/**
 * Unread wants per project other than the active one (see projectUnread.ts).
 *
 * The derivation lives in the store (`unreadByProject`, over `wantKinds`), which
 * is not reactive, so this hook's only job is to subscribe to every slice that
 * derivation reads - the `DeckWants` pattern. Stable slices only, and the
 * result is computed in the render rather than inside a selector: a selector
 * returning a fresh object spins forever.
 */
export function useProjectUnread(): Record<string, number> {
    const seen = useStore((s) => s.seen)
    const paneHold = useStore((s) => s.paneHold)
    const boardTasks = useStore((s) => s.boardTasks)
    const pipelineRun = useStore((s) => s.pipelineRun)
    const stallEpoch = useStore((s) => s.stallEpoch)
    const agentStatus = useStore((s) => s.agentStatus)
    const tabsByProject = useStore((s) => s.tabsByProject)
    const termAgents = useStore((s) => s.termAgents)
    const activeId = useStore((s) => s.activeId)
    const visitedAt = useStore((s) => s.projectVisitedAt)
    void seen
    void paneHold
    void boardTasks
    void pipelineRun
    void stallEpoch
    void agentStatus
    void tabsByProject
    void termAgents
    void activeId
    void visitedAt
    const unreadByProject = useStore((s) => s.unreadByProject)
    return unreadByProject()
}
