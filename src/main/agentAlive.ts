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
 * counts as present when some attached process is neither the helper nor a
 * shell / console-host image. If the pty was spawned as the agent itself (no
 * shell), its own pid passes that test, which is correct.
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

import { ptyPidOf } from "./pty"
import { SHELL_IMAGES, consolePids } from "./shellBusy"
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
    names: Map<number, string> | null
): boolean {
    if (!names) return false
    // The helper attached to SOME console; if the pty's own process is not in
    // its list, that console is not this pane's (or the shell is gone).
    if (!pids.includes(ptyPid)) return false
    return pids.some((pid) => {
        if (pid === helperPid) return false
        const image = names.get(pid)
        return !!image && !SHELL_IMAGES.has(image.toLowerCase())
    })
}

export interface AliveDeps {
    ptyPid: (termId: string) => number | undefined
    consolePids: (pid: number) => Promise<{ pids: number[]; helperPid?: number }>
    processNames: () => Promise<Map<number, string> | null>
}

// Wrapped, not referenced: decisions.ts imports this module, and a test that
// stubs pty.ts without `ptyPidOf` must still be able to load decisions.ts.
const realDeps: AliveDeps = {
    ptyPid: (termId) => ptyPidOf(termId),
    consolePids: (pid) => consolePids(pid),
    processNames: () => processNames()
}

/**
 * Whether the agent in `termId` is still running. One helper fork plus one
 * tasklist (a few hundred ms, at most ~2.5 s + 4 s on their timeouts): it runs
 * only when someone answers, never on the refresh tick.
 */
export async function agentAlive(termId: string, deps: Partial<AliveDeps> = {}): Promise<boolean> {
    const d: AliveDeps = { ...realDeps, ...deps }
    try {
        const pid = d.ptyPid(termId)
        if (!pid) return false
        const list = await d.consolePids(pid)
        if (list.pids.length === 0) return false
        return agentInConsole(list.pids, pid, list.helperPid, await d.processNames())
    } catch {
        return false
    }
}
