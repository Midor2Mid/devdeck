import { confirm, type ConfirmOptions } from "./confirm"

/**
 * Ask before closing a pane whose shell is still running something.
 *
 * Closing a pane kills its process tree, and Undo reopens the shell but not
 * what ran in it: a dev server or a build is gone. Main finds out which shells
 * have a foreground process (main/shellBusy.ts); this module turns that into
 * the question. An idle shell, an agent pane (it has its own Undo that resumes
 * the conversation) or a failed check closes straight away, as before.
 */

/** How long to wait for main's answer before closing without asking. */
const BUSY_TIMEOUT_MS = 3000

/** "node", "node and ping", "node, ping and 2 more". */
function names(list: string[]): string {
    const u = [...new Set(list)]
    if (u.length <= 1) return u[0] ?? "a process"
    if (u.length <= 3) return `${u.slice(0, -1).join(", ")} and ${u[u.length - 1]}`
    return `${u.slice(0, 2).join(", ")} and ${u.length - 2} more`
}

/**
 * One sentence naming what would be stopped, or "" when nothing runs.
 * `labelOf` gives a pane's visible name ("shell 2").
 */
export function runningSentence(busy: Record<string, string[]>, labelOf: (id: string) => string): string {
    const ids = Object.keys(busy).filter((id) => busy[id].length > 0)
    if (ids.length === 0) return ""
    if (ids.length === 1) {
        const id = ids[0]
        return `"${labelOf(id)}" is still running ${names(busy[id])}. Closing stops it, and Undo cannot bring it back.`
    }
    const each = ids.map((id) => `"${labelOf(id)}" (${names(busy[id])})`).join(", ")
    return `${ids.length} terminals are still running something: ${each}. Closing stops them, and Undo cannot bring them back.`
}

/** The confirmation for closing the given busy panes, or null to close without asking. */
export function runningConfirm(busy: Record<string, string[]>, labelOf: (id: string) => string): ConfirmOptions | null {
    const message = runningSentence(busy, labelOf)
    if (!message) return null
    return {
        title: "Stop running process?",
        message,
        confirmLabel: "Close and stop",
        danger: true
    }
}

type BusyApi = (ids: string[]) => Promise<Record<string, string[]>>

function busyApi(): BusyApi | undefined {
    const api = (window as { api?: { pty?: { busy?: BusyApi } } }).api
    return typeof api?.pty?.busy === "function" ? api.pty.busy : undefined
}

/** Whether main can be asked at all (false under a test stub without it). */
export function canCheckBusy(): boolean {
    return typeof window !== "undefined" && busyApi() !== undefined
}

/**
 * Which of `ids` are shells running something. `{}` when the check fails or
 * takes too long: a broken check must never keep a pane from closing.
 */
export async function busyPanes(ids: string[]): Promise<Record<string, string[]>> {
    if (ids.length === 0) return {}
    const ask = canCheckBusy() ? busyApi() : undefined
    if (!ask) return {}
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        const timeout = new Promise<Record<string, string[]>>((resolve) => {
            timer = setTimeout(() => resolve({}), BUSY_TIMEOUT_MS)
        })
        const got = await Promise.race([ask(ids), timeout])
        return got && typeof got === "object" ? got : {}
    } catch {
        return {}
    } finally {
        if (timer) clearTimeout(timer)
    }
}

/** True when the panes may close: nothing runs in them, or the user said so. */
export async function okToClose(ids: string[], labelOf: (id: string) => string): Promise<boolean> {
    const opts = runningConfirm(await busyPanes(ids), labelOf)
    return opts ? confirm(opts) : true
}
