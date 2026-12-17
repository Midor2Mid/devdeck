import { useEffect, useState } from "react"
import { useStore } from "./store"
import { findCollisions, type CardFiles, type Collision } from "./collision"

/**
 * Collisions for the active project's running (Doing) cards.
 *
 * Recomputed when the cards change state - a card enters or leaves Doing, is
 * re-dispatched, or its agent's status flips (a turn ending is when files
 * land) - and never on a timer. The key below is that list of facts as a
 * string, so the effect depends on a primitive: depending on `boardTasks`
 * itself would re-run on every cost or activity write to any card.
 */
export function useCardCollisions(projectId: string | undefined, projectPath: string | undefined): Record<string, Collision[]> {
    const boardTasks = useStore((s) => s.boardTasks)
    const agentStatus = useStore((s) => s.agentStatus)
    const [result, setResult] = useState<Record<string, Collision[]>>({})

    const running = boardTasks.filter(
        (t) => t.projectId === projectId && t.column === "doing" && !!t.dispatchedAt
    )
    const key = running
        .map((t) => [t.id, t.worktree ?? "", t.dispatchedAt, t.termId ? (agentStatus[t.termId] ?? "") : ""].join("\u0001"))
        .join("\u0002")

    useEffect(() => {
        if (!projectPath || !key) {
            setResult({})
            return
        }
        let cancelled = false
        const cards = useStore
            .getState()
            .boardTasks.filter((t) => t.projectId === projectId && t.column === "doing" && !!t.dispatchedAt)
        // One git read per folder: cards in the project root share one tree.
        const dirs = [...new Set(cards.map((t) => t.worktree || projectPath))]
        void Promise.all(
            dirs.map((d) =>
                window.api.git
                    .touchedFiles(d)
                    .then((r) => [d, r.ok ? { files: r.files, clipped: !!r.clipped } : null] as const)
                    // A refused or failed read is unknown, and unknown warns nobody.
                    .catch(() => [d, null] as const)
            )
        ).then((rows) => {
            if (cancelled) return
            const byDir = new Map<string, { files: string[]; clipped: boolean } | null>(rows)
            const input: CardFiles[] = cards.map((t) => {
                const cwd = t.worktree || projectPath
                const read = byDir.get(cwd) ?? null
                return { id: t.id, title: t.title, cwd, files: read?.files ?? null, clipped: read?.clipped }
            })
            setResult(findCollisions(input))
        })
        return () => {
            cancelled = true
        }
    }, [key, projectId, projectPath])

    return result
}
