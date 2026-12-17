import { create } from "zustand"
import { normDir } from "../../shared/paths"
import type { DiffComment } from "./diffComments"

/**
 * Comments waiting to be sent, per repository directory (a project or a card's
 * worktree).
 *
 * Its own small store rather than state in ChangesModal: closing the window,
 * switching views or opening another project's diff must not throw away what
 * the user typed. Session-only on purpose — not written to workspace.json. A
 * comment cites line numbers in a diff that the agent keeps changing; after a
 * restart those numbers are as likely to point at the wrong line as the right
 * one, and sending a stale citation is worse than asking for it again.
 */
interface QueueState {
    byDir: Record<string, DiffComment[]>
    add: (cwd: string, c: DiffComment) => void
    update: (cwd: string, id: string, text: string) => void
    remove: (cwd: string, id: string) => void
    clear: (cwd: string) => void
}

/** The key a directory's queue is stored under. */
export const queueKey = (cwd: string): string => normDir(cwd)

/** A stable empty list, so a selector with no queue does not return a fresh []. */
export const NO_COMMENTS: DiffComment[] = []

export const useCommentQueue = create<QueueState>((set) => ({
    byDir: {},
    add: (cwd, c) =>
        set((s) => {
            const k = queueKey(cwd)
            return { byDir: { ...s.byDir, [k]: [...(s.byDir[k] ?? []), c] } }
        }),
    update: (cwd, id, text) =>
        set((s) => {
            const k = queueKey(cwd)
            const list = s.byDir[k]
            if (!list) return s
            return { byDir: { ...s.byDir, [k]: list.map((c) => (c.id === id ? { ...c, text } : c)) } }
        }),
    remove: (cwd, id) =>
        set((s) => {
            const k = queueKey(cwd)
            const list = s.byDir[k]
            if (!list) return s
            const rest = list.filter((c) => c.id !== id)
            const byDir = { ...s.byDir }
            if (rest.length) byDir[k] = rest
            else delete byDir[k]
            return { byDir }
        }),
    clear: (cwd) =>
        set((s) => {
            const byDir = { ...s.byDir }
            delete byDir[queueKey(cwd)]
            return { byDir }
        })
}))
