/// <reference types="electron-vite/node" />
import createFsWorker from "./dirSizeWorker?nodeWorker"

/**
 * Run a folder walk in a worker thread: `size` (worktreeSize.ts) or `remove`
 * (worktreeRemove.ts, via removeTree). Main's event loop carries every
 * terminal's output; a sync walk through a node_modules on it would freeze
 * them all for seconds.
 *
 * Resolves with whatever arrived before the worker exited or timed out: a
 * path missing from the map was not answered, and every caller treats that as
 * unknown.
 */
export function runFsWorker<T>(op: "size" | "remove", paths: string[], timeoutMs = 120_000): Promise<Map<string, T>> {
    return new Promise((resolve) => {
        const out = new Map<string, T>()
        let worker: ReturnType<typeof createFsWorker>
        try {
            worker = createFsWorker({ workerData: { op, paths } })
        } catch (err) {
            console.error("[fsWorker] could not start the worker:", err)
            resolve(out)
            return
        }
        const timer = setTimeout(() => {
            void worker.terminate()
            resolve(out)
        }, timeoutMs)
        worker.on("message", (m: { path?: string; result?: T; done?: boolean }) => {
            if (typeof m?.path === "string" && m.result !== undefined) out.set(m.path, m.result)
        })
        worker.once("exit", () => {
            clearTimeout(timer)
            resolve(out)
        })
        worker.once("error", (err) => console.error("[fsWorker] worker failed:", err))
    })
}
