/**
 * "Install when agents are done": hold an update install until no agent is
 * mid-turn, then run it exactly once.
 *
 * WHAT "DONE" MEANS. An agent session is done when its CLI has DECLARED the end
 * of a turn — a `Stop` hook signal (`shared/attention.ts`) — and has declared
 * nothing that means "working" since. A `Stop` that lists helpers still running
 * is not the end of the work and does not count. It is never inferred from a quiet pty:
 * silence is what a long tool call, a slow model and a hung network all look
 * like, and installing on a guess is the exact kill this gate exists to stop.
 * The cost of that strictness is real and stated in the dialog: an agent that
 * never sends Stop (hooks off, a CLI without hooks, a resumed agent nobody has
 * prompted) holds the install until its pane closes or the user cancels.
 *
 * WHY THE SPAWN TIME. Pane ids survive a restart of the pane's process, so a
 * Stop recorded for the previous process must not vouch for the new one. A
 * Stop counts only when it arrived at or after the current process's spawn.
 *
 * A pane whose process has exited is not live and so never blocks.
 *
 * Imports nothing from `electron`; timers and the install itself are injected
 * so the whole state machine runs under vitest.
 */
import type { DeclaredSignal } from "../shared/attention"

/** One live agent pty, as the gate needs to see it. Plain shells are excluded by the caller. */
export interface AgentSession {
    id: string
    agentId: string
    /** ms epoch the current process was spawned; undefined if unknown (treated as "now", i.e. no Stop counts). */
    spawnedAt?: number
}

/**
 * `waiting` on start and on every poll tick while waiting; `cancelled` when the
 * user stops the wait; `installing` just before `install` runs (the UI need not
 * repaint for that, the app is about to quit — it exists so the caller can tell
 * the two endings apart); `failed` when `install` threw.
 */
export type GateStatus =
    | { state: "waiting"; busy: number; unsaved?: number }
    | { state: "cancelled" }
    | { state: "installing" }
    /** `install` threw. The wait has ended; a new `wait()` may try again. */
    | { state: "failed"; error: string }

export interface InstallGateDeps {
    /** Live AGENT sessions, read fresh on every check. */
    liveAgentSessions: () => AgentSession[]
    /** Runs the install. Called at most once per wait. */
    install: () => void
    /**
     * How many Editor files are unsaved. A restart discards them, so the wait
     * also holds while this is above zero, exactly as it holds for a busy
     * agent. Optional: absent means none.
     */
    unsaved?: () => number
    /** Tells the UI the wait started, changed, or ended. */
    report: (s: GateStatus) => void
    /** How often to re-check while waiting (catches panes that exit). Default 2000 ms. */
    pollMs?: number
    /**
     * How old a Stop must be before it counts. Default 3000 ms. Sibling Stop
     * hooks may still be running when the first one reports, and a CLI can
     * continue a turn without a UserPromptSubmit (a blocking Stop hook, a
     * queued continuation). This does not make "done" certain; it narrows
     * the window in which a stale Stop is believed.
     */
    graceMs?: number
    now?: () => number
    setInterval?: (fn: () => void, ms: number) => unknown
    clearInterval?: (h: unknown) => void
}

interface Evidence {
    /** Last declared Stop, ms epoch. */
    stopAt: number
    /** Last declared "working", ms epoch. */
    workingAt: number
}

export interface InstallGate {
    /** Feed every declared signal main emits. Unmatched signals (termId null) are ignored. */
    noteSignal: (s: DeclaredSignal) => void
    /** Agent ids of live agent sessions not proven done. Duplicates kept (two panes = two pieces of work). */
    busy: () => string[]
    /** Start waiting. Installs immediately if nothing is busy. Idempotent. */
    wait: () => void
    /** Stop waiting without installing. */
    cancel: () => void
    isWaiting: () => boolean
    /** Re-evaluate now; installs if waiting and nothing is busy. */
    check: () => void
    /**
     * Stop for good, silently: for `teardown()`. A tick or a trailing signal
     * after the user chose "Close anyway" must not start an install mid-quit.
     * After this, `wait()` does nothing.
     */
    halt: () => void
}

export function createInstallGate(deps: InstallGateDeps): InstallGate {
    const evidence = new Map<string, Evidence>()
    const setI = deps.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms))
    const clearI = deps.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>))
    let timer: unknown = null
    let halted = false
    const now = deps.now ?? Date.now
    const graceMs = deps.graceMs ?? 3000

    const isDone = (s: AgentSession): boolean => {
        const ev = evidence.get(s.id)
        if (!ev) return false
        // An unknown spawn time cannot be compared, so nothing vouches for it.
        if (s.spawnedAt === undefined) return false
        return ev.stopAt >= s.spawnedAt && ev.stopAt > ev.workingAt && now() - ev.stopAt >= graceMs
    }

    const busy = (): string[] =>
        deps
            .liveAgentSessions()
            .filter((s) => !isDone(s))
            .map((s) => s.agentId)

    const stop = (): void => {
        if (timer !== null) clearI(timer)
        timer = null
    }

    const check = (): void => {
        if (timer === null) return
        const b = busy().length
        const u = deps.unsaved?.() ?? 0
        if (b === 0 && u === 0) {
            // Latch before installing: `install` quits the app, and anything it
            // triggers synchronously (a signal, a re-check) must not re-enter.
            stop()
            deps.report({ state: "installing" })
            // Caught: this runs inside the hook handler and the poll timer, and
            // a throw there would end the wait with nothing on screen saying so.
            try {
                deps.install()
            } catch (e) {
                deps.report({ state: "failed", error: String((e as Error)?.message ?? e) })
            }
            return
        }
        // Every tick, not only on change: a Settings page opened mid-wait has
        // no other way to learn the wait exists, and it is where the wait is
        // cancelled. The renderer toasts only on the transition into waiting.
        deps.report(u > 0 ? { state: "waiting", busy: b, unsaved: u } : { state: "waiting", busy: b })
    }

    return {
        noteSignal: (s) => {
            if (!s.termId) return
            const ev = evidence.get(s.termId) ?? { stopAt: 0, workingAt: 0 }
            // Stop is the only "done" evidence. A Notification (permission
            // prompt mid-turn, or idle_prompt after a Stop) changes nothing
            // either way; only "working" revokes a Stop.
            // A Stop that leaves helpers running is not one: they wake the agent
            // when they report, and installing now would kill them.
            if (s.event === "Stop" && s.background?.helpers.length) ev.workingAt = Math.max(ev.workingAt, s.at)
            else if (s.event === "Stop") ev.stopAt = Math.max(ev.stopAt, s.at)
            else if (s.state === "working") ev.workingAt = Math.max(ev.workingAt, s.at)
            evidence.set(s.termId, ev)
            check()
        },
        busy,
        wait: () => {
            if (halted || timer !== null) return
            timer = setI(check, deps.pollMs ?? 2000)
            check()
        },
        cancel: () => {
            if (timer === null) return
            stop()
            deps.report({ state: "cancelled" })
        },
        isWaiting: () => timer !== null,
        check,
        halt: () => {
            halted = true
            stop()
        }
    }
}
