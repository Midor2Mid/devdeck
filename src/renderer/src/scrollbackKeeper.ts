import {
    combineRuns,
    dueForCapture,
    prepareForDisk,
    restoredBlock,
    RESTORE_UNREADABLE_LINE,
    type DirtyMark,
    type ScrollbackRead
} from "../../shared/scrollback"
import type { SizeMark } from "../../shared/ptySizeLog"

/**
 * When shell-pane output is snapshotted, and what a pane shows from the last
 * run. No xterm and no store import, so the lifecycle is testable in node; the
 * runtime (scrollbackRuntime.ts) hands it the real serializer and window.api.
 */
export interface KeeperDeps {
    /** Turn main's kept raw buffer into serialize-addon output at the pty's size. */
    serialize: (buffer: string, cols: number, rows: number, sizes?: SizeMark[]) => Promise<string>
    api: {
        source: (id: string) => Promise<{ buffer: string; cols: number; rows: number; sizes?: SizeMark[] } | null>
        save: (id: string, text: string) => Promise<boolean>
        read: (id: string) => Promise<ScrollbackRead>
        prune: (keep: string[]) => Promise<number>
        clear: () => Promise<number>
    }
    /** A plain shell pane - never an agent pane, whose CLI replays its own conversation. */
    isShell: (id: string) => boolean
    /** Settings → Terminal → "Keep shell output between runs". */
    enabled: () => boolean
    now: () => number
}

export interface Keeper {
    /** Every pty:data chunk, app-wide. A replay is a transcript, not new output. */
    noteData: (id: string, replay: boolean) => void
    /** Snapshot every pane that is due. Safe to call on a timer; never overlaps itself per pane. */
    tick: () => Promise<void>
    /**
     * What a pane writes before its shell starts: last run's output framed as
     * such, one line saying it could not be read, or "" (nothing to show).
     * Asked once per pane per run - the answer is cached, so a remount (tab or
     * project switch) shows the same block again instead of losing it, and a
     * StrictMode double-mount gets one read, not two.
     */
    restoreFor: (id: string) => Promise<string>
    /**
     * True once per pane per run, after its restore produced a block: the one
     * spawn that should start ConPTY at the cursor instead of clearing. A
     * remount writes the cached block again but must not re-arm this - a
     * later spawn (a restart over a corpse) is over this run's own screen.
     */
    takeInheritCursor: (id: string) => boolean
    /** Delete saved output for every pane not in the workspace. */
    prune: (keep: string[]) => Promise<number>
    /** The setting went off: stop, forget, and delete everything saved. */
    disable: () => Promise<void>
    /** For tests and diagnostics. */
    dirtyIds: () => string[]
}

export function createKeeper(deps: KeeperDeps): Keeper {
    const dirty = new Map<string, DirtyMark>()
    const inFlight = new Set<string>()
    const restores = new Map<string, Promise<string>>()
    // What each pane restored this run, carried into its next snapshot.
    const carried = new Map<string, string>()
    const inheritOnce = new Set<string>()

    const capture = async (id: string): Promise<void> => {
        inFlight.add(id)
        // Measured, not guessed: read back over CDP for the perf numbers in the
        // round-6-d report (performance.getEntriesByName("scrollback:capture")).
        const t0 = performance.now()
        try {
            const src = await deps.api.source(id)
            // null: not a live shell any more (closed, exited, or main refused).
            if (!src) return
            const own = prepareForDisk(await deps.serialize(src.buffer, src.cols, src.rows, src.sizes))
            const previous = carried.get(id) ?? ""
            // A run that only printed its prompt adds nothing but another
            // rule; three restarts in a row would stack three of them.
            if (previous && !own.includes("\n")) return
            const text = combineRuns(previous, own)
            // Re-checked after the awaits: turning the setting off mid-capture
            // must not let this one snapshot land after the folder was cleared.
            if (!deps.enabled()) return
            await deps.api.save(id, text)
        } catch (err) {
            console.error("[scrollback] capture failed:", err)
        } finally {
            inFlight.delete(id)
            try {
                performance.measure("scrollback:capture", { start: t0, end: performance.now() })
            } catch {
                /* a runtime without User Timing L3 - the number is optional */
            }
        }
    }

    return {
        noteData: (id, replay) => {
            if (replay || !deps.enabled() || !deps.isShell(id)) return
            const now = deps.now()
            const m = dirty.get(id)
            if (m) m.last = now
            else dirty.set(id, { first: now, last: now })
        },
        tick: async () => {
            if (!deps.enabled()) {
                dirty.clear()
                return
            }
            const now = deps.now()
            const due: string[] = []
            for (const [id, m] of dirty) {
                if (inFlight.has(id) || !dueForCapture(m, now)) continue
                dirty.delete(id)
                due.push(id)
            }
            // One at a time: a dozen panes settling together must not stack
            // a dozen 256 KB parses into one frame.
            for (const id of due) await capture(id)
        },
        restoreFor: (id) => {
            const cached = restores.get(id)
            if (cached) return cached
            if (!deps.enabled() || !deps.isShell(id)) return Promise.resolve("")
            const p = deps.api
                .read(id)
                .then((r) => {
                    if (r.kind === "text") {
                        carried.set(id, prepareForDisk(r.text))
                        const block = restoredBlock(r.text)
                        if (block) inheritOnce.add(id)
                        return block
                    }
                    if (r.kind === "unreadable") return RESTORE_UNREADABLE_LINE
                    return ""
                })
                .catch(() => "")
            restores.set(id, p)
            return p
        },
        takeInheritCursor: (id) => inheritOnce.delete(id),
        prune: (keep) => deps.api.prune(keep).catch(() => 0),
        disable: async () => {
            dirty.clear()
            restores.clear()
            carried.clear()
            inheritOnce.clear()
            await deps.api.clear().catch(() => 0)
        },
        dirtyIds: () => [...dirty.keys()]
    }
}
