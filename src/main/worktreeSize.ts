/// <reference types="electron-vite/node" />
import createSizeWorker from "./dirSizeWorker?nodeWorker"
import { normDir } from "../shared/paths"
import type { DirSize } from "./dirSize"

/**
 * Worktree disk sizes, computed off main's thread and cached.
 *
 * Cached per folder until the user asks for a refresh (or the folder is
 * removed): sizing is the expensive part of the Worktrees window, it changes
 * slowly, and the window is opened far more often than a worktree grows.
 * `at` rides along so the window can say how old a number is.
 */
export interface SizeEntry extends DirSize {
    at: number
}

const cache = new Map<string, SizeEntry>()
const inFlight = new Map<string, Promise<SizeEntry | null>>()

/** A worker that never answers must not hold the window's "sizing…" forever. */
const WORKER_TIMEOUT_MS = 120_000

function walk(paths: string[]): Promise<Map<string, DirSize>> {
    return new Promise((resolve) => {
        const out = new Map<string, DirSize>()
        let worker: ReturnType<typeof createSizeWorker>
        try {
            worker = createSizeWorker({ workerData: { paths } })
        } catch (err) {
            console.error("[worktreeSize] could not start the size worker:", err)
            resolve(out)
            return
        }
        const timer = setTimeout(() => {
            void worker.terminate()
            resolve(out)
        }, WORKER_TIMEOUT_MS)
        worker.once("message", (rows: { path: string; size: DirSize }[]) => {
            for (const r of rows) out.set(r.path, r.size)
        })
        // `exit` fires after `message`, and also when the worker died without
        // one - either way this is the moment we know all we are going to.
        worker.once("exit", () => {
            clearTimeout(timer)
            resolve(out)
        })
        worker.once("error", (err) => console.error("[worktreeSize] size worker failed:", err))
    })
}

/**
 * Sizes for `paths`, keyed by the path as given. A path we could not size is
 * absent rather than 0 - an unmeasured folder is not an empty one.
 */
export async function worktreeSizes(paths: string[], refresh: boolean): Promise<Record<string, SizeEntry>> {
    const result: Record<string, SizeEntry> = {}
    const todo: string[] = []
    for (const p of paths) {
        const hit = cache.get(normDir(p))
        if (hit && !refresh) result[p] = hit
        else todo.push(p)
    }
    const fresh = todo.filter((p) => !inFlight.has(normDir(p)))
    if (fresh.length) {
        const batch = walk(fresh)
        for (const p of fresh) {
            const key = normDir(p)
            const one = batch.then((m) => {
                inFlight.delete(key)
                const size = m.get(p)
                if (!size) return null
                const entry = { ...size, at: Date.now() }
                cache.set(key, entry)
                return entry
            })
            inFlight.set(key, one)
        }
    }
    await Promise.all(
        todo.map(async (p) => {
            const entry = await inFlight.get(normDir(p))
            if (entry) result[p] = entry
        })
    )
    return result
}

/** Forget a folder's size - it was just removed. */
export function forgetSize(path: string): void {
    cache.delete(normDir(path))
}
