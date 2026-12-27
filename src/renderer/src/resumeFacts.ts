// The facts a restored agent pane's resume decision is made from, gathered over
// IPC and handed to `planResume`. Shared by the pane's own auto-resume
// (TerminalPane) and Resume all (resumeAll.ts), so the two cannot reach
// different answers about the same pane.
import { useStore } from "./store"
import { useSettings, isUnsafeAgent, type AgentPreset } from "./settings"
import { planResume, type ResumePlan } from "./resumePlan"

export interface GatheredPlan {
    plan: ResumePlan
    preset: AgentPreset | undefined
    /** The directory the plan was made for (the session's cwd). */
    paneCwd: string
    /** The directory's transcripts as listed, newest first. */
    transcripts: { sessionId: string; writtenSinceLaunch?: boolean }[]
    /** This pane's recorded conversation was gone from disk and was forgotten. */
    forgotOwn: boolean
}

/**
 * Gather and plan, or null when there is nothing safe to decide on: the reads
 * failed, the transcript folder could not be listed (`null` is "could not
 * read", not "no conversations"), or `stale()` turned true across an await.
 *
 * `stale` is checked after every await and before the one side effect (the
 * forget of a binding whose transcript is gone), so a pane that stopped waiting
 * for this answer is never changed by it.
 */
export async function gatherResumePlan(termId: string, stale: () => boolean): Promise<GatheredPlan | null> {
    const st = useStore.getState()
    const agentId0 = st.agentOf(termId)
    // Same rule as everywhere else a session's directory is resolved, so an
    // empty termCwd cannot read as "no conversations here".
    const paneCwd = st.sessionCwd(termId)
    const preset = useSettings.getState().agentById(agentId0)
    const canResumeById = !!preset?.resumeIdArgs?.includes("{id}")

    let bindings: Awaited<ReturnType<typeof window.api.agentSessions.all>>
    let listed: Awaited<ReturnType<typeof window.api.transcripts.list>>
    try {
        ;[bindings, listed] = await Promise.all([
            window.api.agentSessions.all(),
            canResumeById ? window.api.transcripts.list(paneCwd) : Promise.resolve([])
        ])
    } catch (err) {
        console.warn("auto-resume: could not read sessions", err)
        return null
    }
    if (stale()) return null
    // `null` = the folder could not be read (e.g. EPERM from an AV scan at
    // startup), which is not "no conversations". Forgetting a binding on that
    // evidence would lose it for good, so change nothing.
    if (listed === null) {
        console.warn("auto-resume: could not list transcripts for", paneCwd)
        return null
    }
    const transcripts = listed

    // A recorded conversation only counts if its transcript is still on disk.
    // Without that a deleted conversation would keep claiming its id (and
    // resume would be handed an id the CLI refuses).
    const onDisk = new Set(transcripts.map((t) => t.sessionId))
    const live = (id: string | undefined): string | undefined =>
        !canResumeById || (id && onDisk.has(id)) ? id : undefined

    let forgotOwn = false
    // Every AGENT pane whose directory is this one. A shell pane sharing the
    // repo is not a claimant for "which agent owns this conversation" -
    // counting it would make an otherwise unambiguous case ambiguous, which
    // is the same refusal `attribute()` gets wrong-way-round if it counts
    // shells.
    // Read AFTER the awaits: other panes have been deciding in the meantime, and
    // the snapshot taken before them does not know what they just resumed.
    const now = useStore.getState()
    const panesInCwd = now.agentPanesInCwd(paneCwd).map((p) => {
        const entry = bindings[p.termId]
        // An entry recorded against a different directory or a different
        // agent is not about this pane any more.
        const usable = entry && entry.cwd === p.cwd && entry.agentId === p.agentId
        const persisted = usable ? live(entry.cliSessionId) : undefined
        if (usable && !persisted && p.termId === termId) {
            // THIS pane's recorded conversation is gone. Forget the binding
            // and plan the pane as unbound, so it falls to rule 2 or 3.
            window.api.agentSessions.forget(termId)
            forgotOwn = true
        }
        // Failing a persisted entry, a conversation this pane resumed earlier
        // in THIS run still claims it - otherwise a pane that resumed by pick
        // or inference (no hooks, so no entry) would look "unclaimed", and
        // with A2 its own fresh writes would read as another terminal's.
        return {
            termId: p.termId,
            boundSessionId: persisted ?? live(now.resumedThisRun[p.termId])
        }
    })

    const plan = planResume({
        termId,
        canResumeById,
        panesInCwd,
        transcripts,
        // The whole line that would run: a bypass flag can sit in the resume
        // arguments as well as in the command.
        unsafe: !!preset && isUnsafeAgent(`${preset.command} ${preset.resumeIdArgs ?? ""}`)
    })
    return { plan, preset, paneCwd, transcripts, forgotOwn }
}
