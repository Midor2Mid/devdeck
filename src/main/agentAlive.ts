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
 * Fails CLOSED, the opposite of shellBusy: no helper, a timeout, a console list
 * that does not contain the pty's own pid, no tasklist, or a platform other
 * than Windows all answer "not there". A wrong "not there" costs a refused tap
 * and a card that goes away (the prompt can still be answered in the terminal);
 * a wrong "there" types into a shell.
 */

import { basename } from "path"
import { ptyPidOf } from "./pty"
import { SHELL_IMAGES, consolePids, liveHelperPids } from "./shellBusy"
import { processNames } from "./system"

/**
 * True when `pids` (the console's process list) holds a live process that is
 * not a shell, a console host or the helper. Pure.
 *
 * A pid tasklist did not name is not counted: it most likely exited between
 * the two reads, and an unknown is never evidence of an agent.
 */
export function agentInConsole(
    pids: number[],
    ptyPid: number,
    helperPid: number | undefined,
    names: Map<number, string> | null,
    otherHelpers: ReadonlySet<number> = liveHelperPids,
    ownImage?: string
): boolean {
    if (!names) return false
    // The helper attached to SOME console; if the pty's own process is not in
    // its list, that console is not this pane's (or the shell is gone).
    if (!pids.includes(ptyPid)) return false
    return pids.some((pid) => {
        if (pid === ptyPid || pid === helperPid || otherHelpers.has(pid)) return false
        const image = names.get(pid)?.toLowerCase()
        if (!image || SHELL_IMAGES.has(image) || NOT_AGENT_IMAGES.has(image)) return false
        return image !== ownImage
    })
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

/**
 * Whether the agent in `termId` is still running. One helper fork plus one
 * pid-filtered tasklist per candidate, in parallel (a few hundred ms, at most
 * ~2.5 s + 4 s on their timeouts): it runs only when someone answers, never on
 * the refresh tick.
 */
export function agentAlive(termId: string, deps: Partial<AliveDeps> = {}): Promise<boolean> {
    // One probe per pane at a time: concurrent answers (desk + phone, two
    // phones) share it, so two helpers never sit on one console together.
    const running = inFlight.get(termId)
    if (running) return running
    const p = probe(termId, { ...realDeps, ...deps }).finally(() => inFlight.delete(termId))
    inFlight.set(termId, p)
    return p
}

const inFlight = new Map<string, Promise<boolean>>()

async function probe(termId: string, d: AliveDeps): Promise<boolean> {
    try {
        const pid = d.ptyPid(termId)
        if (!pid) return false
        const list = await d.consolePids(pid)
        if (list.pids.length === 0) return false
        // agentInConsole repeats every check below; this only decides which
        // pids are worth naming. The pty, the helpers and nothing else left
        // means no agent, without asking tasklist at all.
        if (!list.pids.includes(pid)) return false
        const candidates = list.pids.filter((p) => p !== pid && p !== list.helperPid && !liveHelperPids.has(p))
        if (candidates.length === 0) return false
        const names = await d.processNames(candidates)
        return agentInConsole(list.pids, pid, list.helperPid, names, liveHelperPids, ownExeImage())
    } catch {
        return false
    }
}
