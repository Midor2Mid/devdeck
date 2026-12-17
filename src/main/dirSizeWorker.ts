import { parentPort, workerData } from "worker_threads"
import { dirSize } from "./dirSize"

// Worker entry: walks each folder in `workerData.paths` and posts one result
// per path, in order. Bundled by electron-vite's `?nodeWorker` import in
// worktreeSize.ts, so it ships as its own file next to index.js.
const paths: string[] = Array.isArray(workerData?.paths) ? workerData.paths : []
parentPort?.postMessage(paths.map((p) => ({ path: p, size: dirSize(p) })))
