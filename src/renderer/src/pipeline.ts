/**
 * Agent pipelines - ordered, repeatable multi-agent workflows. Each step sends
 * a prompt to an agent session, waits for that agent to settle (go idle), then
 * advances. Same-agent steps reuse one session so context carries across them;
 * a step can force a fresh session. This module holds the pure data shape +
 * helpers so the sequencing logic is unit-testable without React/IPC.
 */

import type { StepGate } from "./gate"

/** Where a run goes after a step: on to the next, stop, or jump to a step id. */
export type BranchTarget = "next" | "stop" | { goto: string }

export interface PipelineStep {
    id: string
    /** Display title for the step (shown in the runner). */
    title: string
    /** Agent preset id this step talks to (e.g. "claude"). */
    agentId: string
    /** Prompt sent to the agent for this step. */
    prompt: string
    /** Force a brand-new agent session instead of reusing the agent's session. */
    fresh: boolean
    /** Optional success gate - only advance if the agent's output passes. */
    gate?: StepGate
    /** Wait this many ms before running the step (0/undefined = no wait). */
    delayMs?: number
    /** Pause the run for manual Continue/Stop before this step runs. */
    checkpoint?: boolean
    /** Where to go when the step passes (default "next"). */
    onPass?: BranchTarget
    /** Where to go when the gate ultimately fails (default: from gate.onFail, else "stop"). */
    onFail?: BranchTarget
}

/**
 * Resolve where a run goes next: returns the next step index, or -1 to stop.
 * An unknown goto id resolves to -1 (stop) so a broken reference can't hang the
 * run. Pure so the routing is unit-testable.
 */
export function resolveTarget(
    target: BranchTarget | undefined,
    currentIndex: number,
    steps: PipelineStep[],
    fallback: BranchTarget = "next"
): number {
    const t = target ?? fallback
    if (t === "next") return currentIndex + 1
    if (t === "stop") return -1
    return steps.findIndex((s) => s.id === t.goto)
}

/** The fail target for a step, honoring the legacy gate.onFail if no step.onFail. */
export function failTarget(step: PipelineStep): BranchTarget {
    if (step.onFail) return step.onFail
    return step.gate?.onFail === "continue" ? "next" : "stop"
}

/** Hard cap on step executions per run — a backstop against goto loops. */
export const RUN_STEP_CAP = 50

export interface Pipeline {
    id: string
    name: string
    steps: PipelineStep[]
}

/** A file-watch trigger that auto-runs a pipeline when matching files change. */
export interface PipelineTrigger {
    id: string
    enabled: boolean
    pipelineId: string
    /** Project directory to watch recursively. */
    projectPath: string
    /** Glob to match changed files (relative). "" = any file. */
    glob: string
    /** Quiet period after the last change before firing, ms. */
    debounceMs: number
}

export type PipelineRunStatus =
    | "running"
    | "waiting"
    | "paused"
    | "done"
    | "stopped"
    | "error"

export type StepRunStatus = "pending" | "running" | "done" | "failed" | "skipped"

/** Live state of one step within a run (drives the timeline UI). */
export interface PipelineStepState {
    title: string
    agentId: string
    status: StepRunStatus
    /** Note about this step's gate outcome. */
    gateMsg?: string
    /** Session this step ran in (for jump-to). */
    termId?: string
}

export interface PipelineRun {
    pipelineId: string
    name: string
    /** Index of the step currently executing (0-based). */
    stepIndex: number
    total: number
    stepTitle: string
    status: PipelineRunStatus
    /** Transient note about the current step's gate (e.g. "✓ gate passed"). */
    gateMsg?: string
    /** Per-step status for the run timeline. */
    steps: PipelineStepState[]
    /** When the run started — the start of its cost window. */
    startedAt?: number
    /** Project the run is executing in, so its spend can be attributed. */
    projectPath?: string
}

/** A pipeline is runnable if it has a name and at least one step with a prompt. */
export function isRunnable(p: Pipeline): boolean {
    return !!p.name.trim() && p.steps.some((s) => s.prompt.trim().length > 0)
}

/**
 * Why a step's agent cannot run it, or null when it can. "removed": the id names
 * no agent at all (a preset deleted, or a profile seeded with one that was never
 * there). "normal": the preset exists but is a fixed-command shell, not an AI
 * agent, so it cannot take a prompt. The editor's <select> lists AI agents only
 * and falls back to showing its FIRST option for any other value - so without
 * this the editor named a target the run would never use.
 */
export function stepAgentProblem(
    agentId: string,
    agents: readonly { id: string; runMode?: string }[]
): "removed" | "normal" | null {
    const a = agents.find((x) => x.id === agentId)
    if (!a) return "removed"
    return a.runMode === "normal" ? "normal" : null
}

/**
 * The agent a new step starts on: the first preset that can take a prompt. A
 * normal-mode preset first in the list would otherwise be picked and the step
 * born broken. With no AI preset at all, the first preset (or "claude") is used
 * and the editor's stepAgentProblem warning says why it cannot run.
 */
export function defaultStepAgentId(agents: readonly { id: string; runMode?: string }[]): string {
    return agents.find((a) => a.runMode !== "normal")?.id ?? agents[0]?.id ?? "claude"
}

/** Drop empty steps (no prompt) - they would stall the runner waiting on nothing. */
export function runnableSteps(p: Pipeline): PipelineStep[] {
    return p.steps.filter((s) => s.prompt.trim().length > 0)
}

/**
 * Decide which session a step uses. Reuse the live session already opened for
 * this agent in the current run, unless the step forces a fresh one or no
 * session exists yet. `liveByAgent` maps agentId -> termId opened so far.
 */
export function sessionPlan(
    step: PipelineStep,
    liveByAgent: Record<string, string | undefined>
): { reuse: boolean; termId?: string } {
    const existing = liveByAgent[step.agentId]
    if (!step.fresh && existing) return { reuse: true, termId: existing }
    return { reuse: false }
}

/** Move an item within a list (for step reordering). Returns a new array. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
    if (to < 0 || to >= list.length || from < 0 || from >= list.length) return list
    const next = list.slice()
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    return next
}
