import { parentPort, workerData } from "worker_threads"
import { dirSize, findLinks } from "./dirSize"

// Worker entry, bundled by electron-vite's `?nodeWorker` import (fsWorker.ts).
// Posts one message per path as it finishes, then `done`, so a timeout keeps
// every answer that had already arrived.
const op: string = workerData?.op === "links" ? "links" : "size"
const paths: string[] = Array.isArray(workerData?.paths) ? workerData.paths : []
for (const p of paths) {
    parentPort?.postMessage({ path: p, result: op === "links" ? findLinks(p) : dirSize(p) })
}
parentPort?.postMessage({ done: true })
