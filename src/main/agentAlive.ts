/**
 * Is anything besides the shell still running in a pane - asked at the moment
 * an Approve / Deny is about to be typed into it.
 *
 * An agent pane is a shell with the agent's command typed into it. When the
 * agent exits, its last screen - permission prompt included - is still the
 * tail, the session is still a live pty, and the card still reads as a live
 * question. Typing the answer then hands `y` + Enter or `1` to the bare shell,
 * and under cmd.exe that runs a `y.bat` / `1.bat` from the current directory -
 * which a cloned repo can plant. The screen cannot tell those two states apart;
 * the process list can.
 *
 * How: the same console process list shellBusy.ts reads (node-pty's helper,
 * `GetConsoleProcessList` on the pty's console), named by tasklist. The agent
 * counts as present when some attached process is neither the pty's own
 * process, a helper (this probe's or a concurrent one's), a DevDeck process,
 * nor a shell / console-host / WSL-relay image. The pty's own process is
 * excluded outright: createPty always spawns a shell and types the agent's
 * command into it, so the root is never the agent - and a shell whose image is
 * not in SHELL_IMAGES (wsl.exe, a custom shell) would otherwise read as an
 * agent forever. Under WSL the agent is a Linux process this cannot see, so a
 * WSL pane always answers "not there" (fails closed).
 *
 * What it is NOT: a check that the agent is the shell's foreground child.
 * Windows has no foreground process group; the console list is every process
 * attached to the pane, so a background job (`start /b`) or a descendant that
 * outlived the agent (an orphaned MCP server still on the console) reads as
 * present. The decision's screen binding (`tailHash`) is still checked after
 * this, so that only matters while the dead agent's prompt is still exactly
 * what the screen shows.
 *
 * Three answers, not two (`AgentPresence`):
 *   - "alive": something that is not a shell, a console host, a WSL relay or a
 *     helper is attached;
 *   - "gone": positive evidence of a bare shell - the pty's own process is a
 *     known shell and everything else attached is named and is a shell, a
 *     console host or a helper;
 *   - "unknown": the probe could not tell - no helper, a timeout, a console
 *     list without the pty's own pid, no tasklist, an unnamed pid, a WSL pane
 *     (the agent is a Linux process this cannot see), a shell image it does
 *     not know, or a platform other than Windows.
 * Callers fail CLOSED on both "gone" and "unknown" (nothing is typed), the
 * opposite of shellBusy. Only "gone" may be reported as "the agent exited":
 * "unknown" said that before and hid a live WSL agent from every count.
 */

import { basename } from "path"
import { ptyPidOf } from "./pty"
import { SHELL_IMAGES, consolePids, liveHelperPids } from "./shellBusy"
import { processNames } from "./system"

/** What the probe found in a pane's console. See the header for each. */
export type AgentPresence = "alive" | "gone" | "unknown"

/**
 * What `pids` (the console's process list) says about the agent. `names`
 * should name the pty's own pid as well as the others: "gone" needs the root
 * to be a known shell (a wsl.exe root is a WSL pane, and a bare one says
 * nothing). Pure.
 *
 * A pid tasklist did not name most likely exited between the two reads; it
 * is never evidence of an agent, and never evidence of its absence either.
 */
export function consolePresence(
    pids: number[],
    ptyPid: number,
    helperPid: number | undefined,
    names: Map<number, string> | null,
    otherHelpers: ReadonlySet<number> = liveHelperPids,
    ownImage?: string
): AgentPresence {
    if (!names) return "unknown"
    // The helper attached to SOME console; if the pty's own process is not in
    // its list, that console is not this pane's (or the shell is gone).
    if (!pids.includes(ptyPid)) return "unknown"
    let unsure = false
    for (const pid of pids) {
        if (pid === ptyPid || pid === helperPid || otherHelpers.has(pid)) continue
        const image = names.get(pid)?.toLowerCase()
        if (!image || NOT_AGENT_IMAGES.has(image)) unsure = true
        else if (!SHELL_IMAGES.has(image) && image !== ownImage) return "alive"
    }
    const root = names.get(ptyPid)?.toLowerCase()
    if (unsure || !root || !SHELL_IMAGES.has(root)) return "unknown"
    return "gone"
}

/** True only when the console positively holds an agent (`consolePresence`). Pure. */
export function agentInConsole(
    pids: number[],
    ptyPid: number,
    helperPid: number | undefined,
    names: Map<number, string> | null,
    otherHelpers: ReadonlySet<number> = liveHelperPids,
    ownImage?: string
): boolean {
    return consolePresence(pids, ptyPid, helperPid, names, otherHelpers, ownImage) === "alive"
}

/** Windows-side WSL processes: relays for a Linux agent that cannot be seen. Lower case. */
const NOT_AGENT_IMAGES = new Set(["wsl.exe", "wslhost.exe", "wslrelay.exe"])

/**
 * This app's own image (lower case) under Electron, where a forked helper runs
 * as this executable; undefined under plain Node (tests), where it would be
 * node.exe and exclude a real agent.
 */
function ownExeImage(): string | undefined {
    return process.versions.electron ? basename(process.execPath).toLowerCase() : undefined
}

export interface AliveDeps {
    ptyPid: (termId: string) => number | undefined
    consolePids: (pid: number) => Promise<{ pids: number[]; helperPid?: number }>
    /** Names for `pids` only; `null` when tasklist could not answer. */
    processNames: (pids: number[]) => Promise<Map<number, string> | null>
}

// Wrapped, not referenced: decisions.ts imports this module, and a test that
// stubs pty.ts without `ptyPidOf` must still be able to load decisions.ts.
const realDeps: AliveDeps = {
    ptyPid: (termId) => ptyPidOf(termId),
    consolePids: (pid) => consolePids(pid),
    processNames: (pids) => processNames(pids)
}
/** The real dependencies, by identity: only they get the platform check (tests inject their own). */
const realDepsRef: AliveDeps = realDeps

/**
 * Whether the agent in `termId` is still running. One helper fork plus one
 * pid-filtered tasklist per candidate, in parallel (a few hundred ms, at most
 * ~2.5 s + 4 s on their timeouts): it runs only when someone answers, never on
 * the refresh tick.
 */
export function agentAlive(termId: string, deps: Partial<AliveDeps> = {}): Promise<AgentPresence> {
    // One probe per pane at a time: concurrent answers (desk + phone, two
    // phones) share it, so two helpers never sit on one console together.
    const running = inFlight.get(termId)
    if (running) return running
    const d = Object.keys(deps).length === 0 ? realDepsRef : { ...realDeps, ...deps }
    const p = probe(termId, d).finally(() => inFlight.delete(termId))
    inFlight.set(termId, p)
    return p
}

const inFlight = new Map<string, Promise<AgentPresence>>()

async function probe(termId: string, d: AliveDeps): Promise<AgentPresence> {
    try {
        // Off Windows there is no console list to read: never "gone".
        if (d === realDepsRef && process.platform !== "win32") return "unknown"
        const pid = d.ptyPid(termId)
        if (!pid) return "unknown"
        const list = await d.consolePids(pid)
        // [] is consolePids' answer for a failure or a timeout.
        if (list.pids.length === 0 || !list.pids.includes(pid)) return "unknown"
        // The pty's own pid is named too: "gone" needs it to be a known shell.
        const ask = list.pids.filter((p) => p !== list.helperPid && !liveHelperPids.has(p))
        const names = await d.processNames(ask)
        return consolePresence(list.pids, pid, list.helperPid, names, liveHelperPids, ownExeImage())
    } catch {
        return "unknown"
    }
}
