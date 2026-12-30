/**
 * Which shell panes are running something: a dev server, a build, `ping -t`.
 *
 * Closing a pane kills its whole process tree (pty.ts `reapTree`), and Undo
 * reopens the pane but not the process, so a shell with a foreground child is
 * work in progress the same way an agent is (audit2 TERMINAL-13). A shell
 * sitting at its prompt is not, and must not prompt: a warning shown on every
 * close teaches the user to click through it.
 *
 * How: every process that runs inside a ConPTY attaches to that pseudo-console.
 * node-pty ships a helper that attaches to a shell's console and returns
 * `GetConsoleProcessList` (it is what node-pty's own Windows `kill()` uses),
 * and it must run in a separate process because a process has one console.
 * The list holds the shell, its children, and the helper itself. Wrapper
 * shells (Git Bash's `bash.exe` starts `usr\bin\bash.exe`) and console hosts
 * are dropped by image name, so only real work is left.
 *
 * Fails open: if the helper or tasklist cannot run, nothing reads as busy.
 * A broken check must never be what stops a pane or the window from closing.
 */

import { fork } from "child_process"
import { existsSync } from "fs"
import { dirname, join } from "path"
import { processNames } from "./system"

/** Images that are a shell or a console host, never the work itself. Lower case. */
export const SHELL_IMAGES = new Set([
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "bash.exe",
    "sh.exe",
    "zsh.exe",
    "fish.exe",
    "nu.exe",
    "conhost.exe",
    "openconsole.exe"
])

/**
 * Pids of console-list helpers forked and not yet exited. A helper attaches to
 * the console it lists, so a second helper on the same console appears in the
 * first one's list; agentAlive.ts must never read one as an agent.
 */
export const liveHelperPids = new Set<number>()

/** How long one console check may take before it counts as "nothing running". */
const CHECK_TIMEOUT_MS = 2500

/**
 * The names of the processes doing work in one console, sorted and without
 * duplicates. Pure, so the filtering is tested without a console.
 *
 * `pids` is the console's process list; `shellPid` and `helperPid` are the
 * two members that are never work. A pid tasklist did not name is kept as
 * "a process": it is attached and alive, so it is something running.
 */
export function workNames(
    pids: number[],
    shellPid: number,
    helperPid: number | undefined,
    names: Map<number, string> | null
): string[] {
    const out = new Set<string>()
    for (const pid of pids) {
        if (pid === shellPid || pid === helperPid) continue
        const image = names?.get(pid)
        if (image && SHELL_IMAGES.has(image.toLowerCase())) continue
        // Without a name map we cannot tell a wrapper shell from work, and
        // guessing "busy" would prompt on every Git Bash pane.
        if (!names) continue
        out.add(image ? image.replace(/\.exe$/i, "").toLowerCase() : "a process")
    }
    return [...out].sort()
}

/** The helper's path, or null when node-pty's Windows package is not installed. */
function helperPath(): string | null {
    try {
        // The package's `exports` names only lib/index.js, so resolve that and
        // take its folder: the helper sits beside it.
        const script = join(dirname(require.resolve("@lydell/node-pty-win32-x64")), "conpty_console_list_agent.js")
        return existsSync(script) ? script : null
    } catch {
        return null
    }
}

/**
 * The pids attached to `shellPid`'s console, plus the helper's own pid so the
 * caller can drop it. `[]` on any failure or timeout.
 */
export function consolePids(shellPid: number): Promise<{ pids: number[]; helperPid?: number }> {
    return new Promise((resolve) => {
        const script = helperPath()
        if (process.platform !== "win32" || !script || !(shellPid > 0)) {
            resolve({ pids: [] })
            return
        }
        let done = false
        const finish = (v: { pids: number[]; helperPid?: number }): void => {
            if (done) return
            done = true
            clearTimeout(timer)
            resolve(v)
        }
        let child: ReturnType<typeof fork>
        try {
            // fork runs the script with this executable as plain Node
            // (Electron sets ELECTRON_RUN_AS_NODE for a fork), never a shell.
            child = fork(script, [String(shellPid)], { stdio: ["ignore", "ignore", "ignore", "ipc"] })
        } catch {
            finish({ pids: [] })
            return
        }
        const helper = child.pid
        if (helper) {
            liveHelperPids.add(helper)
            // Until the process is gone, not until it answers: it is still
            // attached to the console between its message and its exit.
            child.once("exit", () => liveHelperPids.delete(helper))
            child.once("error", () => liveHelperPids.delete(helper))
        }
        const timer = setTimeout(() => {
            try {
                child.kill()
            } catch {
                /* already gone */
            }
            finish({ pids: [] })
        }, CHECK_TIMEOUT_MS)
        child.on("message", (m: unknown) => {
            const list = (m as { consoleProcessList?: unknown })?.consoleProcessList
            const pids = Array.isArray(list) ? list.filter((p): p is number => Number.isInteger(p) && p > 0) : []
            finish({ pids, helperPid: child.pid })
        })
        child.on("error", () => finish({ pids: [] }))
        child.on("exit", () => finish({ pids: [] }))
    })
}

export interface BusyDeps {
    /** The shell pid of a live, non-agent session, or undefined. */
    shellPid: (id: string) => number | undefined
    consolePids: (shellPid: number) => Promise<{ pids: number[]; helperPid?: number }>
    /** Names for `pids` only; `null` when tasklist could not answer. */
    processNames: (pids: number[]) => Promise<Map<number, string> | null>
}

const realDeps: Omit<BusyDeps, "shellPid"> = {
    consolePids,
    processNames
}

/**
 * For each id that is a live shell running something, the names of what runs.
 * Ids that are idle, agents, exited or unknown are absent from the result.
 */
export async function busyShells(
    ids: string[],
    deps: Pick<BusyDeps, "shellPid"> & Partial<BusyDeps>
): Promise<Record<string, string[]>> {
    const d: BusyDeps = { ...realDeps, ...deps }
    const shells = ids
        .map((id) => ({ id, pid: d.shellPid(id) }))
        .filter((s): s is { id: string; pid: number } => typeof s.pid === "number" && s.pid > 0)
    if (shells.length === 0) return {}
    const lists = await Promise.all(shells.map((s) => d.consolePids(s.pid)))
    // Only a console with someone besides the shell and the helper needs names.
    const extra = lists.flatMap((l, i) => l.pids.filter((p) => p !== shells[i].pid && p !== l.helperPid))
    if (extra.length === 0) return {}
    const names = await d.processNames(extra)
    const out: Record<string, string[]> = {}
    shells.forEach((s, i) => {
        const work = workNames(lists[i].pids, s.pid, lists[i].helperPid, names)
        if (work.length > 0) out[s.id] = work
    })
    return out
}
