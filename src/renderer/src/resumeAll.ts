// "Resume all" (round 6, item 16c): one click for every restored agent pane in
// a project whose conversation the planner can NAME (an exact binding or the
// sole claimant). An ambiguous hold keeps its own card - batching a guess is
// still a guess - and so does a pane whose facts could not be read.
import { useStore, SHELL } from "./store"
import { useSettings, resumeByIdCommand } from "./settings"
import { collectLeaves } from "./layout"
import { heldByOther } from "./resumePlan"
import { gatherResumePlan } from "./resumeFacts"
import { paneRegistry } from "./paneRegistry"
import { ptyCreateOpts } from "./paneSpawn"
import type { Tab } from "./store"

export interface ResumeAllResult {
    /** Resumed into a named conversation. */
    resumed: number
    /** Held for a choice only the user can make (which conversation); their cards stay. */
    asked: number
    /** Nothing to resume (no conversation in the folder, or the agent cannot resume by id); their cards offer Start. */
    nothing: number
    /** The facts could not be read, or no process could be started; their cards stay. */
    unreadable: number
}

/** The project's agent panes still held for a resume decision, in tab order. Pure. */
/**
 * The verb for the bulk button over `held`: "Resume all" only when at least one
 * of their presets can actually resume a conversation. When none can, every
 * card starts a new conversation, and "Resume" over-promised what it did.
 */
export function bulkVerb(
    held: string[],
    termAgents: Record<string, string>,
    presetOf: (agentId: string) => { resumeArgs?: string; resumeIdArgs?: string } | undefined
): "Resume" | "Start" {
    return held.some((id) => {
        const p = presetOf(termAgents[id] ?? SHELL)
        return !!p && (!!p.resumeArgs || !!p.resumeIdArgs?.includes("{id}"))
    })
        ? "Resume"
        : "Start"
}

export function heldPanes(
    tabs: Tab[],
    paneHold: Record<string, "resume" | "restart">,
    termAgents: Record<string, string>
): string[] {
    return [...new Set(tabs.flatMap((t) => collectLeaves(t.root)))].filter(
        (id) => paneHold[id] === "resume" && (termAgents[id] ?? SHELL) !== SHELL
    )
}

/** What a Resume all did, in words. Each count is named only when it is not zero. Pure. */
export function resumeAllMessage(r: ResumeAllResult): string {
    const parts: string[] = []
    const s = (n: number): string => (n === 1 ? "" : "s")
    if (r.resumed) parts.push(`Resumed ${r.resumed} session${s(r.resumed)}.`)
    // "pane", not "tab": a held session can sit in a split, and its card is
    // on the pane. Each bucket says only what the plan knew.
    const its = (n: number, one: string, many: string): string => (n === 1 ? one : many)
    if (r.asked)
        parts.push(
            `${r.asked} need${r.asked === 1 ? "s" : ""} you to choose a conversation; ` +
                `${its(r.asked, "its pane shows", "their panes show")} the choice.`
        )
    if (r.nothing)
        parts.push(
            `${r.nothing} ha${r.nothing === 1 ? "s" : "ve"} nothing to resume; ` +
                `${its(r.nothing, "its pane offers", "their panes offer")} Start.`
        )
    if (r.unreadable)
        parts.push(
            `${r.unreadable} couldn't be resumed from here; ` +
                `${its(r.unreadable, "its pane still offers", "their panes still offer")} the choice.`
        )
    return parts.join(" ") || "Nothing was waiting to resume."
}

/**
 * Resume every nameable held pane in `projectId`.
 *
 * SEQUENTIAL on purpose: each resume records its conversation (`noteResumed`),
 * which is a claim the next pane's plan must see - planning them in parallel
 * would let two panes infer the same conversation.
 *
 * A mounted pane starts through its own spawn (registered on `paneRegistry`),
 * so the pane on screen is the one that starts. One that is not on screen is
 * spawned from here, like the Browser's dev server: it would otherwise sit
 * "resumed" with no process until someone opened its tab.
 */
export async function resumeAll(projectId: string): Promise<ResumeAllResult> {
    const result: ResumeAllResult = { resumed: 0, asked: 0, nothing: 0, unreadable: 0 }
    // Continuation commands already run, by command + directory (see below).
    const continued = new Set<string>()
    const st0 = useStore.getState()
    const ids = heldPanes(st0.tabsByProject[projectId] ?? [], st0.paneHold, st0.termAgents)
    for (const termId of ids) {
        const agent0 = useStore.getState().agentOf(termId)
        // Still waiting, and still the same agent: anything else means the pane
        // was answered (by its own card or auto-resume) while we were busy.
        const stale = (): boolean =>
            useStore.getState().paneHold[termId] !== "resume" || useStore.getState().agentOf(termId) !== agent0
        if (stale()) continue
        const g = await gatherResumePlan(termId, stale)
        if (stale()) continue
        if (!g) {
            result.unreadable++
            continue
        }
        if (g.plan.kind === "hold") {
            // An agent with a continuation flag but no resume-by-id (`codex
            // resume`): the planner cannot NAME a conversation, so it holds as
            // no-support, and the button that said "Resume all" (bulkVerb counts
            // resumeArgs) started nothing. The pane's own Resume runs the flag
            // (`command resumeArgs`), so this does too - but once per command
            // and directory: a second `--continue` in the same folder would
            // reattach to the SAME conversation, and batching that guess is
            // still a guess. Its card stays, with Resume and Start fresh.
            const cont = g.plan.reason === "no-support" ? continueCommand(g.preset) : undefined
            if (cont) {
                const key = cont + "\0" + g.paneCwd
                if (continued.has(key)) {
                    result.asked++
                    continue
                }
                const h = paneRegistry.get(termId)
                if (!h?.resume && !spawnOffscreen(projectId, termId, cont)) {
                    result.unreadable++
                    continue
                }
                continued.add(key)
                h?.resume?.(cont, false)
                useStore.getState().releaseHold(termId)
                result.resumed++
                continue
            }
            // The card words these two differently, so the toast does too: one
            // is a question about WHICH conversation, the other has none.
            if (g.plan.reason === "no-transcripts" || g.plan.reason === "no-support") result.nothing++
            else result.asked++
            continue
        }
        const sessionId = g.plan.sessionId
        const cmd = g.preset ? resumeByIdCommand(g.preset, sessionId) : undefined
        // The preset cannot build a resume-by-id command: nothing to resume
        // (its card says the same, as `no-support`).
        if (!cmd) {
            result.nothing++
            continue
        }
        // Another pane took this conversation since the plan was made: a
        // genuine choice for the user, which the card offers.
        if (heldByOther(useStore.getState().resumedThisRun, termId, sessionId)) {
            result.asked++
            continue
        }
        const handle = paneRegistry.get(termId)
        // Off screen, spawn first: with no shell to run (Custom, blank path)
        // nothing started, and claiming the conversation or releasing the hold
        // would make the pane start FRESH when shown while the record says
        // resumed (review N4).
        if (!handle?.resume && !spawnOffscreen(projectId, termId, cmd)) {
            result.unreadable++
            continue
        }
        useStore.getState().noteResumed(termId, sessionId)
        if (handle?.resume) handle.resume(cmd, g.plan.kind === "sole-claimant")
        useStore.getState().releaseHold(termId)
        result.resumed++
    }
    return result
}

/**
 * The pane card's Resume for a preset with a continuation flag:
 * `command resumeArgs`, or undefined when there is no flag. Pure.
 */
export function continueCommand(preset: { command: string; resumeArgs?: string } | undefined): string | undefined {
    const cmd = preset?.command.trim()
    const flag = preset?.resumeArgs?.trim()
    return cmd && flag ? `${cmd} ${flag}` : undefined
}

export interface StartAllResult {
    /** Started, each in a new conversation. */
    started: number
    /** No command to run, or no process could be started; their cards stay. */
    failed: number
}

/** What a Start all did, in words. Pure. */
export function startAllMessage(r: StartAllResult): string {
    const parts: string[] = []
    if (r.started) parts.push(`Started ${r.started} session${r.started === 1 ? "" : "s"}.`)
    if (r.failed)
        parts.push(
            `${r.failed} couldn't be started from here; ` +
                `${r.failed === 1 ? "its pane still offers" : "their panes still offer"} Start.`
        )
    return parts.join(" ") || "Nothing was waiting to start."
}

/**
 * Start every held agent pane in `projectId` in a new conversation: the bulk
 * button when `bulkVerb` says "Start", i.e. no held pane's agent can resume.
 *
 * It used to run `resumeAll`, whose plan holds every such pane as
 * `no-support`, so "Start all" started nothing and said "nothing to resume" -
 * a button that did not do what it said. This is each card's own Start
 * (`resolveHold("fresh")`, the preset's command), once per pane.
 */
export async function startAll(projectId: string): Promise<StartAllResult> {
    const result: StartAllResult = { started: 0, failed: 0 }
    const st0 = useStore.getState()
    const ids = heldPanes(st0.tabsByProject[projectId] ?? [], st0.paneHold, st0.termAgents)
    for (const termId of ids) {
        const s = useStore.getState()
        // Answered by its own card meanwhile.
        if (s.paneHold[termId] !== "resume") continue
        const cmd = useSettings.getState().agentById(s.agentOf(termId))?.command
        const handle = paneRegistry.get(termId)
        if (!cmd || (!handle?.resume && !spawnOffscreen(projectId, termId, cmd))) {
            result.failed++
            continue
        }
        handle?.resume?.(cmd, false)
        useStore.getState().releaseHold(termId)
        result.started++
    }
    return result
}

/** Spawn a pane that is not on screen. False when there is no shell to run. */
function spawnOffscreen(projectId: string, termId: string, cmd: string): boolean {
    const s = useStore.getState()
    const settings = useSettings.getState()
    const agentId = s.agentOf(termId)
    const opts = ptyCreateOpts({
        termId,
        cmd,
        cwd: s.termCwd[termId] ?? s.projects.find((p) => p.id === projectId)?.path,
        cols: 80,
        rows: 24,
        projectId,
        agentId,
        preset: settings.agentById(agentId),
        mcp: settings.mcpServer,
        shell: settings.resolveShell(s.termShells[termId] ?? settings.terminal.shell)
    })
    if (!opts) return false
    s.noteSpawnAttempt(termId)
    window.api.pty.create(opts)
    return true
}
