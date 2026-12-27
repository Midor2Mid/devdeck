import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { glossaryTip } from "../glossary"
import { createPortal } from "react-dom"
import type { AgentPreset } from "../settings"
import { isUnsafeAgent, useSettings } from "../settings"
import { launchModelOptions } from "../models"
import { useStore } from "../store"
import { holdersSummary, type CwdHolder } from "../ownership"
import { placeFloating } from "../floating"
import { usePopover } from "./usePopover"
import { programOf } from "../probeView"

/** One instant action in the popover's "or open" list: a command, SSH host, shell or pipeline. */
export interface LaunchExtraItem {
    key: string
    label: string
    /** Badge or icon before the label. */
    lead?: ReactNode
    /** A qualifier after the label, such as "NOT ON PATH". */
    tag?: string
    tip?: string
    /** Shown, but off; `tip` says why. Selecting it still runs `onSelect` (e.g. to open Settings). */
    disabled?: boolean
    unsafe?: boolean
    onSelect: () => void
}

export interface LaunchExtraSection {
    title: string
    items: LaunchExtraItem[]
}

/**
 * Options for one agent launch, hung off the launch button rather than placed in
 * front of it.
 *
 * The plain click stays instant — "a new agent session should be one keystroke"
 * is the whole point of that button, and it's bound to Ctrl+Shift+Enter. This is
 * the caret path, for the launch where you want to say something extra first.
 *
 * It is the ONE launch surface (ROADMAP item 18): the terminal bar's caret and
 * the deck's per-project "+" both open it, where there used to be three
 * popovers with four rule sets. The top half launches an agent (which agent,
 * model, worktree, or resume its last conversation); `extras` lists what else
 * the caller can open in one click - saved commands, SSH hosts, shells,
 * pipelines. The deck passes no extras (its one difference): it shows agent
 * sessions only, so a shell started there would not appear on it. A worktree is offered only for
 * the active project, because that is where `newAgentInWorktree` creates one.
 */
export function LaunchOptions({
    agents,
    allowWorktree,
    defaultBranch,
    cwd,
    anchor,
    extras = [],
    offPath,
    onResume,
    onLaunch,
    onClose
}: {
    /** AI presets to choose from, the one to preselect first. May be empty when only `extras` apply. */
    agents: AgentPreset[]
    allowWorktree: boolean
    /** Seed for the branch name when launching into a worktree. */
    defaultBranch?: string
    /**
     * Working tree this launch would join. Given it, the popover names the agents
     * already holding changes there instead of only warning that they might.
     */
    cwd?: string
    /** The button this hangs off — used to position it. */
    anchor: HTMLElement | null
    /** Instant actions listed under the launch form. */
    extras?: LaunchExtraSection[]
    /** True for a preset whose command the probe could not find on PATH. */
    offPath?: (a: AgentPreset) => boolean
    /** Resume the preset's last conversation; offered when the chosen preset has resumeArgs. */
    onResume?: (agentId: string) => void
    /** `model` is set only when the launch picked something other than the preset's default. */
    onLaunch: (agentId: string, opts: { worktree: boolean; branch: string; model?: string }) => void
    onClose: () => void
}): JSX.Element {
    const [agentId, setAgentId] = useState(agents[0]?.id ?? "")
    // What the layout depends on: the number of rows, not the number of sections.
    const extraCount = extras.reduce((n, x) => n + x.items.length, 0)
    const [worktree, setWorktree] = useState(false)
    // null = untouched, so the launch carries no override and the pane keeps
    // following its preset's default (an edit to that default reaches it on restart).
    const [modelChoice, setModelChoice] = useState<string | null>(null)
    const models = useSettings((s) => s.models)
    const [branch, setBranch] = useState(defaultBranch ?? "")
    const branchRef = useRef<HTMLInputElement>(null)
    const rootRef = useRef<HTMLDivElement>(null)
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
    const holdersIn = useStore((s) => s.holdersIn)
    const [holders, setHolders] = useState<CwdHolder[]>([])
    // Sessions whose working tree could not be read this time. Not zero holders:
    // "nobody is in here" and "I could not find out" are different sentences.
    const [unreadable, setUnreadable] = useState(0)
    // The all-clear below is a claim, and `holdersIn` awaits one `git status` per
    // live session. Rendering it before the answer arrives states it for the
    // whole round trip - seconds, on a locked or slow repo.
    const [checking, setChecking] = useState(true)
    // Not a git repository: no worktree to make, and no change list to read.
    const [notRepo, setNotRepo] = useState(false)

    // Asked once when the popover opens: the answer needs a git call per live
    // session, and this is a transient surface. Ignored if it resolves after the
    // popover has gone.
    useEffect(() => {
        if (!cwd) return
        let live = true
        setChecking(true)
        setNotRepo(false)
        // Only a folder that exists (changes 0, not null) and that git reads no
        // branch from. A missing folder or a failed call keeps the worktree
        // option; its own flow reports the real error.
        void window.api.git
            .status(cwd)
            .then((g) => live && setNotRepo(!g.isRepo && g.changes === 0))
            .catch(() => live && setNotRepo(false))
        void holdersIn(cwd)
            .then((r) => {
                if (!live) return
                setHolders(r.holders)
                setUnreadable(r.unreadable)
            })
            .finally(() => live && setChecking(false))
        return () => {
            live = false
        }
    }, [cwd, holdersIn])

    /**
     * Rendered through a portal to <body> and positioned from the anchor's rect.
     *
     * Two clipping problems forced this, both of which left the popover present
     * in the DOM but invisible — the DOM assertions passed while nothing was on
     * screen. First, the deck strip is an `overflow-x: auto` scroller, which
     * clips an absolutely positioned child. Switching to `position: fixed` isn't
     * enough either: a `transform` on any ancestor turns it into the containing
     * block and re-clips it. A portal leaves the subtree entirely, so neither
     * applies.
     *
     * Flips above the anchor when there's no room below, which is the deck's
     * case, and re-measures when the branch row appears and changes the height.
     */
    useLayoutEffect(() => {
        const box = rootRef.current
        if (!box || !anchor) return
        const b = box.getBoundingClientRect()
        // Right-aligned to the button it hangs off.
        const p = placeFloating(
            anchor.getBoundingClientRect(),
            { width: b.width, height: b.height },
            { width: window.innerWidth, height: window.innerHeight },
            { side: "bottom", align: "end", gap: 6 }
        )
        setPos({ left: p.left, top: p.top })
    }, [worktree, agents.length, extraCount, anchor])

    // The shared dismiss: Escape, an outside press that still reaches what it
    // landed on, focus into the popover once it is measured (it is
    // `visibility: hidden` until then, and a hidden element cannot take focus -
    // which is why Escape and Enter used to do nothing after a mouse open), and
    // focus back to the caret on close. The root takes focus, so Enter launches.
    const anchorRef = useRef<HTMLElement | null>(anchor)
    anchorRef.current = anchor
    usePopover({ open: true, onClose, popoverRef: rootRef, anchorRef, ready: pos !== null, initialFocus: "self" })
    useEffect(() => {
        if (worktree) branchRef.current?.focus()
    }, [worktree])

    const chosen = agents.find((a) => a.id === agentId)
    // Only where a model can actually be passed: a preset with no model env var
    // would ignore the choice, and a select that changes nothing is a lie.
    const canPickModel = !!chosen?.modelEnv
    const modelValue = modelChoice ?? chosen?.model ?? ""
    // A worktree with no branch name has nothing to create.
    const blocked = worktree && !branch.trim()

    const missing = !!chosen && !!offPath?.(chosen)
    const canResume = !!onResume && !!chosen?.resumeArgs

    const launch = (): void => {
        if (!agentId || blocked) return
        const model = canPickModel && modelChoice !== null && modelChoice !== chosen?.model ? modelChoice : undefined
        onLaunch(agentId, { worktree, branch: branch.trim(), model })
        onClose()
    }

    return createPortal(
        <>
            <div
                className="launch-opts"
                ref={rootRef}
                tabIndex={-1}
                data-overlay
                // Hidden until measured, so it never flashes at the top-left.
                style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
                onKeyDown={(e) => {
                    // Enter launches from anywhere in the form - but a focused
                    // button (an extras row, Resume) does its own thing.
                    if (e.target instanceof HTMLButtonElement) return
                    if (e.key === "Enter" && !e.shiftKey && agents.length > 0) {
                        e.preventDefault()
                        launch()
                    }
                }}
            >
                {agents.length > 1 && (
                    <label className="launch-opts-row">
                        <span className="launch-opts-label">Agent</span>
                        <select
                            value={agentId}
                            onChange={(e) => {
                                setAgentId(e.target.value)
                                setModelChoice(null)
                            }}
                        >
                            {agents.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.name}
                                    {offPath?.(a) ? " (not on PATH)" : ""}
                                </option>
                            ))}
                        </select>
                    </label>
                )}

                {chosen && canPickModel && (
                    <label className="launch-opts-row">
                        <span className="launch-opts-label">Model</span>
                        <select value={modelValue} onChange={(e) => setModelChoice(e.target.value)}>
                            {launchModelOptions(chosen.model, models).map((o) => (
                                <option key={o.value} value={o.value}>
                                    {o.label}
                                </option>
                            ))}
                        </select>
                    </label>
                )}

                {missing && chosen && (
                    // The command-presence marker (DESIGN.md): an inference,
                    // so muted with a dashed rule, never the risk stripe; and
                    // not a gate - an alias the PATH walk cannot see still works.
                    <p className="launch-opts-hint launch-opts-presence">
                        <code>{programOf(chosen.command)}</code> was not found on your PATH. It may still work if
                        it is an alias.
                    </p>
                )}

                {chosen && isUnsafeAgent(chosen.command) && (
                    <p className="launch-opts-warn">
                        Skips permission prompts — it can edit and run anything here without asking.
                    </p>
                )}

                {allowWorktree && notRepo && (
                    <p className="launch-opts-hint">
                        Git reads no branch here (not a repository, or no commit yet), so there is no worktree to give it.
                    </p>
                )}
                {allowWorktree && !notRepo && (
                    <>
                        <label className="launch-opts-check" data-tip={glossaryTip("worktree")}>
                            <input
                                type="checkbox"
                                checked={worktree}
                                onChange={(e) => setWorktree(e.target.checked)}
                            />
                            <span>in a new git worktree</span>
                        </label>
                        {worktree ? (
                            <label className="launch-opts-row">
                                <span className="launch-opts-label">Branch</span>
                                <input
                                    ref={branchRef}
                                    value={branch}
                                    placeholder="feature/thing"
                                    onChange={(e) => setBranch(e.target.value)}
                                />
                            </label>
                        ) : holders.length > 0 ? (
                            // Someone is actually in here: name them and what they're
                            // holding, so the worktree checkbox is a decision rather
                            // than a precaution.
                            <p className="launch-opts-warn">{holdersSummary(holders)}</p>
                        ) : checking ? (
                            <p className="launch-opts-hint">Checking who else is working here…</p>
                        ) : unreadable > 0 ? (
                            // The all-clear below is a claim. Do not make it on the
                            // strength of a read that failed.
                            <p className="launch-opts-warn">
                                Couldn&apos;t check {unreadable === 1 ? "one session" : `${unreadable} sessions`} for
                                changes, so this may still collide with an agent already working here.
                            </p>
                        ) : (
                            <p className="launch-opts-hint">
                                Its own checkout, so it can&apos;t collide with an agent already
                                working in this project.
                            </p>
                        )}
                    </>
                )}

                {agents.length > 0 && (
                    <div className="launch-opts-foot">
                        {canResume && chosen && onResume && (
                            <button
                                type="button"
                                className="launch-opts-resume"
                                // Resume continues the conversation in this
                                // checkout; it cannot also make a worktree.
                                aria-disabled={worktree ? true : undefined}
                                data-tip={
                                    worktree
                                        ? "Resume continues in this project's own checkout - untick the worktree to resume"
                                        : `Continue your last ${chosen.name} conversation here (${chosen.command} ${chosen.resumeArgs})`
                                }
                                onClick={() => {
                                    if (worktree) return
                                    onResume(chosen.id)
                                    onClose()
                                }}
                            >
                                Resume
                            </button>
                        )}
                        <span className="launch-opts-kbd">Enter</span>
                        <button className="accent" disabled={blocked} onClick={launch}>
                            Launch{chosen ? ` ${chosen.name}` : ""}
                        </button>
                    </div>
                )}

                {extras.some((x) => x.items.length > 0) && (
                    <div className={"launch-opts-more" + (agents.length === 0 ? " alone" : "")}>
                        {extras
                            .filter((x) => x.items.length > 0)
                            .map((x) => (
                                // Plain buttons in labelled groups, not role=menu: this
                                // is a form popover with a list under it, and a menu
                                // role promises arrow-key navigation it does not have.
                                <div key={x.title} role="group" aria-labelledby={`launch-more-${x.title}`}>
                                    <div className="agent-menu-divider" id={`launch-more-${x.title}`}>
                                        {x.title}
                                    </div>
                                    {x.items.map((it) => (
                                        <div
                                            key={it.key}
                                            className={"agent-menu-row" + (it.unsafe ? " agent-menu-unsafe" : "")}
                                        >
                                            <button
                                                type="button"
                                                className="agent-menu-name"
                                                aria-disabled={it.disabled ? true : undefined}
                                                data-tip={it.tip}
                                                onClick={() => {
                                                    onClose()
                                                    it.onSelect()
                                                }}
                                            >
                                                {it.lead}
                                                {it.label}
                                                {it.tag && <span className="probe-tag qualified">{it.tag}</span>}
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            ))}
                    </div>
                )}
            </div>
        </>,
        document.body
    )
}
