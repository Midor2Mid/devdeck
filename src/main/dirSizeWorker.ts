import { parentPort, workerData } from "worker_threads"
import { dirSize } from "./dirSize"
import { removeTree } from "./removeTree"

// Worker entry, bundled by electron-vite's `?nodeWorker` import (fsWorker.ts).
// `size`: posts one message per path as it finishes, so a timeout keeps every
// answer that had already arrived. `remove`: deletes each path with
// removeTree (links never followed) and posts { ok } or { ok: false, code }.
const op: string = workerData?.op === "remove" ? "remove" : "size"
const paths: string[] = Array.isArray(workerData?.paths) ? workerData.paths : []
for (const p of paths) {
    if (op === "remove") {
        try {
            // `.git` last: a part-way failure leaves the worktree known to git.
            removeTree(p, [".git"])
            parentPort?.postMessage({ path: p, result: { ok: true } })
        } catch (err) {
            parentPort?.postMessage({ path: p, result: { ok: false, code: (err as NodeJS.ErrnoException).code ?? "error" } })
        }
    } else {
        parentPort?.postMessage({ path: p, result: dirSize(p) })
    }
}
parentPort?.postMessage({ done: true })
