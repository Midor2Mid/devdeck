import { useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "../store"
import { useSettings, aiModeAgents } from "../settings"
import { AgentKey } from "./AgentKey"
import { Icon } from "./Icon"
import { LaunchOptions } from "./LaunchOptions"
import { contextMenu } from "../contextmenu"
import { toast } from "../toast"
import { useProbe } from "../useProbe"
import { cardMark } from "../probeView"
import { projectContextMenu } from "../projectMenu"
import { stripSummary, type DeckStrip } from "../deck"
import { useKeyStatus } from "../keyStatus"

/** Stable empty list, so the probe is idle while the popover is closed. */
const NO_PRESETS: never[] = []

export function ProjectStrip({ strip }: { strip: DeckStrip }): JSX.Element {
    const activeId = useStore((s) => s.activeId)
    const view = useStore((s) => s.view)
    const activePane = useStore((s) => (s.activeId ? s.activePaneByProject[s.activeId] : undefined))
    const setActiveProject = useStore((s) => s.setActiveProject)
    const newTabIn = useStore((s) => s.newTabIn)
    const newAgentInWorktree = useStore((s) => s.newAgentInWorktree)
    const projects = useStore((s) => s.projects)
    const agents = useSettings((s) => s.agents)
    // Filter in a memo, not in the selector — a fresh array from a zustand
    // selector re-renders forever (React #185).
    const aiAgents = useMemo(() => aiModeAgents(agents), [agents])
    const [pickOpen, setPickOpen] = useState(false)
    // Probed only while the popover is open: the probe starts a shell.
    const probe = useProbe(pickOpen ? aiAgents : NO_PRESETS)
    const addRef = useRef<HTMLButtonElement>(null)
    // Another surface asking for this popover (askLaunch): an inert "send to
    // agent" answers its click with the fix. Only the active project's strip
    // answers, and only to a bump after mount - not to the count it mounts on.
    const launchAsk = useStore((s) => s.launchAsk)
    const seenAsk = useRef(launchAsk)
    useEffect(() => {
        if (launchAsk === seenAsk.current) return
        seenAsk.current = launchAsk
        if (strip.projectId === activeId) setPickOpen(true)
    }, [launchAsk, strip.projectId, activeId])

    const keyStatusOf = useKeyStatus()
    // "1 needs you · 2 working": the strip's own count, from the same status
    // derivation each key paints with, so the two cannot disagree.
    const summary = stripSummary(strip.keys.map((k) => keyStatusOf(k)))
    const project = projects.find((p) => p.id === strip.projectId)
    const isActive = strip.projectId === activeId

    return (
        <div className={"deck-strip" + (isActive ? " active" : "")}>
            <button
                className="deck-strip-label"
                onClick={() => setActiveProject(strip.projectId)}
                onContextMenu={(e) => contextMenu(e, projectContextMenu(strip.projectId))}
                data-tip={project?.path}
                data-tip-pos="top"
            >
                {strip.projectName}
                {summary && <span className="deck-strip-count">{summary}</span>}
            </button>
            <div className="deck-strip-keys">
                {strip.keys.map((k) => (
                    <AgentKey
                        key={k.termId}
                        session={k}
                        active={view === "terminal" && k.termId === activePane}
                        compressed={strip.compressed}
                    />
                ))}
                {/* Unlike the terminal bar's "+ <agent>", this button names no
                    agent — so firing a paid CLI straight off it was a guess at
                    what you meant. It asks instead, in the same popover as the
                    terminal bar's caret. A worktree is offered on the active
                    project's strip only: that is where one is created. */}
                <span className="deck-add-wrap">
                    <button
                        ref={addRef}
                        className="deck-add"
                        // A tip is a hover-only visual; the accessible name has
                        // to be permanent (DESIGN.md), so it is stated too.
                        aria-label="Start an agent session here…"
                        data-tip="Start an agent session here…"
                        data-tip-pos="top"
                        onClick={() => setPickOpen((v) => !v)}
                    >
                        <Icon name="plus" size={14} />
                    </button>
                    {pickOpen && (
                        <LaunchOptions
                            anchor={addRef.current}
                            agents={aiAgents.length ? aiAgents : agents}
                            allowWorktree={isActive && !!project}
                            offPath={(a) => cardMark(a, probe.report) === "not-on-path"}
                            onResume={(agentId) => {
                                const a = agents.find((x) => x.id === agentId)
                                if (a?.resumeArgs) newTabIn(strip.projectId, a.id, `${a.command} ${a.resumeArgs}`)
                            }}
                            cwd={isActive ? project?.path : undefined}
                            onLaunch={(agentId, opts) => {
                                if (!opts.worktree) {
                                    newTabIn(strip.projectId, agentId, undefined, opts.model)
                                    return
                                }
                                // Re-checked at click time: the worktree goes in
                                // the ACTIVE project, which may have changed
                                // while the popover was open. Not a silent
                                // fallback to the project's own checkout.
                                if (useStore.getState().activeId !== strip.projectId) {
                                    toast(`Nothing started: switch to ${strip.projectName} to start in a worktree.`)
                                    return
                                }
                                void newAgentInWorktree(agentId, opts.branch, opts.model)
                            }}
                            onClose={() => setPickOpen(false)}
                        />
                    )}
                </span>
            </div>
        </div>
    )
}
