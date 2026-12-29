import { useEffect, useState } from "react"
import { useStore } from "../store"
import { formatCost } from "../board"
import type { StepRunStatus } from "../pipeline"
import { Icon, type IconName } from "./Icon"

const STATUS_LABEL: Record<string, string> = {
    running: "running",
    waiting: "needs you",
    // A checkpoint: the run is blocked on you pressing Continue. Said in the
    // blocked-on-you table's words, not as a neutral "paused".
    paused: "waiting for you",
    done: "done",
    stopped: "stopped",
    error: "error"
}

// Icon-set marks, not Unicode glyphs (DESIGN.md, Shapes).
const STEP_ICON: Record<StepRunStatus, IconName> = {
    pending: "circle",
    running: "circleHalf",
    done: "check",
    failed: "close",
    skipped: "minus"
}

/**
 * Floating indicator for the active pipeline run: current step, progress, and a
 * Stop control. Click it to expand a per-step timeline (status + gate note +
 * jump-to-session). Auto-hides a few seconds after the run finishes.
 */
export function PipelineBar(): JSX.Element | null {
    const run = useStore((s) => s.pipelineRun)
    const stop = useStore((s) => s.stopPipeline)
    const resume = useStore((s) => s.resumePipeline)
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    const [open, setOpen] = useState(false)
    const [cost, setCost] = useState<number | null>(null)

    // What the run has spent so far. Polled rather than derived, because the
    // numbers come from transcript files the agents are still writing. Local state
    // only — putting this in the store would re-render every pipeline consumer on
    // each tick for a figure only this bar shows.
    const startedAt = run?.startedAt
    const projectPath = run?.projectPath
    const runStatus = run?.status
    useEffect(() => {
        if (!startedAt || !projectPath) return
        let live = true
        const read = (): void => {
            void window.api.usage
                .window(projectPath, startedAt, Date.now())
                .then((b) => {
                    if (live) setCost(b.cost)
                })
                .catch(() => undefined)
        }
        read()
        // Stop polling once the run has settled — one last read has already run.
        if (runStatus !== "running" && runStatus !== "waiting" && runStatus !== "paused") {
            return () => {
                live = false
            }
        }
        const t = setInterval(read, 15_000)
        return () => {
            live = false
            clearInterval(t)
        }
    }, [startedAt, projectPath, runStatus])

    if (!run) return null

    const pct = Math.round(((run.stepIndex + (run.status === "done" ? 1 : 0)) / run.total) * 100)
    const live = run.status === "running" || run.status === "waiting" || run.status === "paused"

    return (
        <div className={"pipeline-bar k-" + run.status}>
            {/* The keyboard's way in to the step timeline: a real button.
                The info block stays clickable as a larger pointer target. */}
            <button
                type="button"
                className="pipeline-icon"
                aria-expanded={open}
                aria-label={open ? "Hide steps" : "Show steps"}
                onClick={() => setOpen((v) => !v)}
                data-tip={open ? "Hide steps" : "Show steps"}
            >
                <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
            </button>
            <div className="pipeline-info" onClick={() => setOpen((v) => !v)}>
                <div className="pipeline-title">
                    {run.name}
                    <span className="pipeline-step-count">
                        {Math.min(run.stepIndex + 1, run.total)}/{run.total}
                    </span>
                    <span className={"pipeline-status s-" + run.status}>
                        {STATUS_LABEL[run.status] ?? run.status}
                    </span>
                    {cost !== null && cost > 0 && (
                        <span
                            className="board-card-cost"
                            data-tip={`About ${formatCost(cost)} spent since this run started${live ? " (so far)" : ""}`}
                        >
                            {formatCost(cost)}
                        </span>
                    )}
                </div>
                {!open && (
                    <div className="pipeline-step">
                        {run.stepTitle}
                        {run.gateMsg && <span className="pipeline-gate"> · {run.gateMsg}</span>}
                    </div>
                )}
                <div className="pipeline-progress">
                    <div className="pipeline-progress-fill" style={{ transform: "scaleX(" + pct / 100 + ")" }} />
                </div>
                {open && (
                    <div className="pipeline-steps">
                        {run.steps.map((st, i) => (
                            <div key={i} className={"pipeline-step-row st-" + st.status}>
                                <span className="pipeline-step-icon" role="img" aria-label={st.status}>
                                    <Icon name={STEP_ICON[st.status]} size={12} />
                                </span>
                                <span className="pipeline-step-name">{st.title}</span>
                                {st.gateMsg && <span className="pipeline-gate">{st.gateMsg}</span>}
                                <span className="spacer" />
                                {st.termId && (
                                    <button
                                        className="btn-min"
                                        aria-label="Jump to this session"
                                        data-tip="Jump to this session"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            jumpToTerm(st.termId!)
                                        }}
                                    >
                                        <Icon name="arrowRight" size={12} />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {run.status === "paused" && (
                <button className="btn-min accent" onClick={resume} data-tip="Continue the run">
                    Continue
                </button>
            )}
            <button
                className="btn-min"
                onClick={stop}
                aria-label={live ? "Stop pipeline" : "Dismiss"}
                data-tip={live ? "Stop pipeline" : "Dismiss"}
            >
                {live ? "Stop" : <Icon name="close" size={12} />}
            </button>
        </div>
    )
}
