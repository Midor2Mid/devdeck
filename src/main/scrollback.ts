import { app } from "electron"
import { join } from "path"
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from "fs"
import { atomicWrite } from "./atomic"
import {
    isScrollbackId,
    utf8Length,
    SCROLLBACK_MAX_BYTES,
    type ScrollbackRead
} from "../shared/scrollback"

/**
 * Saved shell-pane output, one file per pane under `<userData>/scrollback/`.
 *
 * Deliberately not in workspace.json: that file is rewritten on every layout
 * change and its loader guards the user's whole layout, so megabytes of
 * terminal text do not belong in it, and a damaged scrollback file must never
 * be able to cost anyone their tabs.
 *
 * Writes are coalesced: the renderer sends a snapshot when a pane's output
 * settles, main keeps the newest per pane in memory and writes the dirty ones
 * every FLUSH_MS and synchronously at quit (`flushSync` from teardown). A crash
 * loses at most one flush interval.
 *
 * What lands here is whatever the shell printed, which can include secrets.
 * It stays in userData (the user's profile; 0600 on POSIX), is deleted when
 * its pane is closed, and is never written when the setting is off.
 */

/**
 * Short on purpose (audit2 TERMINAL-14, fix2). The renderer already waits for
 * a pane's output to settle (CAPTURE_QUIET_MS) and sends one snapshot per
 * settle, so this is not what bounds disk traffic - it only batches panes
 * that settle together. At 20 s, and again at 2 s on top of the renderer's
 * wait, it was what a crash lost.
 */
export const FLUSH_MS = 250
/** A file larger than this was not written by this module; refuse to read it. */
const READ_LIMIT = SCROLLBACK_MAX_BYTES * 2

const pending = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | null = null

export function scrollbackDir(): string {
    return join(app.getPath("userData"), "scrollback")
}

/** Only ever called with an id that passed `isScrollbackId`, so it cannot leave the folder. */
function fileFor(id: string): string {
    return join(scrollbackDir(), `${id}.txt`)
}

function schedule(): void {
    if (timer) return
    timer = setTimeout(() => {
        timer = null
        flushSync()
    }, FLUSH_MS)
    // Never the reason the process stays up.
    timer.unref?.()
}

/**
 * Hold the newest snapshot for a pane. `false` = refused (bad id, not a
 * string, over the byte cap). An empty snapshot means the pane's last run
 * printed nothing worth keeping, so its file goes.
 */
export function put(id: unknown, text: unknown): boolean {
    if (!isScrollbackId(id) || typeof text !== "string") return false
    if (utf8Length(text) > SCROLLBACK_MAX_BYTES) return false
    if (text === "") {
        remove(id)
        return true
    }
    pending.set(id, text)
    schedule()
    return true
}

/** Write every held snapshot now. Returns what it did, for the quit-time measurement. */
export function flushSync(): { files: number; bytes: number; ms: number } {
    const t0 = performance.now()
    let files = 0
    let bytes = 0
    if (timer) {
        clearTimeout(timer)
        timer = null
    }
    if (pending.size === 0) return { files, bytes, ms: 0 }
    try {
        mkdirSync(scrollbackDir(), { recursive: true, mode: 0o700 })
    } catch (err) {
        console.error("[scrollback] cannot create folder:", err)
        pending.clear()
        return { files, bytes, ms: performance.now() - t0 }
    }
    for (const [id, text] of pending) {
        try {
            atomicWrite(fileFor(id), text, 0o600)
            files++
            bytes += utf8Length(text)
        } catch (err) {
            // One pane's failed write must not cost the others theirs.
            console.error("[scrollback] write failed:", err)
        }
    }
    pending.clear()
    return { files, bytes, ms: performance.now() - t0 }
}

/** The saved output for one pane. A held (unflushed) snapshot wins over the file. */
export function read(id: unknown): ScrollbackRead {
    if (!isScrollbackId(id)) return { kind: "none" }
    const held = pending.get(id)
    if (held !== undefined) return { kind: "text", text: held }
    const file = fileFor(id)
    try {
        if (statSync(file).size > READ_LIMIT) return { kind: "unreadable" }
        return { kind: "text", text: readFileSync(file, "utf8") }
    } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { kind: "none" }
        return { kind: "unreadable" }
    }
}

/** The pane was closed for good: forget its output, held and on disk. */
export function remove(id: unknown): void {
    if (!isScrollbackId(id)) return
    pending.delete(id)
    try {
        unlinkSync(fileFor(id))
    } catch {
        // ENOENT is the common case; anything else is retried by the next prune.
    }
}

/**
 * Delete every saved file whose pane is not in `keep`. Run once the renderer
 * has loaded the workspace, so a pane closed while the app was not running to
 * hear it (a crash, the phone) does not leave its output on disk forever.
 * Returns how many files went. A `keep` that is not an array of strings is
 * refused outright - an empty list here means "delete everything", and that
 * must never be the result of a malformed message.
 */
export function prune(keep: unknown): number {
    if (!Array.isArray(keep) || !keep.every((k) => typeof k === "string")) return 0
    const keepSet = new Set(keep as string[])
    for (const id of [...pending.keys()]) if (!keepSet.has(id)) pending.delete(id)
    let names: string[]
    try {
        names = readdirSync(scrollbackDir())
    } catch {
        return 0
    }
    let removed = 0
    for (const name of names) {
        const m = /^(.+)\.txt$/.exec(name)
        // Leftover temp files from a write that died mid-way go too.
        const stray = /\.tmp$/.test(name)
        if (!stray && (!m || !isScrollbackId(m[1]) || keepSet.has(m[1]))) continue
        try {
            unlinkSync(join(scrollbackDir(), name))
            removed++
        } catch {
            /* in use or already gone */
        }
    }
    return removed
}

/** The setting was turned off: nothing saved stays. */
export function clearAll(): number {
    return prune([])
}
