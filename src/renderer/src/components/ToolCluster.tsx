import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { useSettings } from "../settings"
import { Icon } from "./Icon"
import { IconButton } from "./IconButton"
import { contextMenu } from "../contextmenu"
import { TaskRunner } from "./TaskRunner"
import { ContextIndex } from "./ContextIndex"
import { DECK_VIEWS, viewKeysLive } from "./ViewKeys"
import { useIdeasStatus } from "../useIdeasStatus"
import { useViewportClamp } from "./useViewportClamp"
import { useGlossary } from "./GlossaryModal"

/**
 * The deck bar's tools: Scripts, Settings, More.
 *
 * Five became three with D1. `Agent context files` and `AI usage` moved into
 * More because they are visits, not glances — a 16px glyph each was two more
 * unnamed buttons on a bar whose whole job is to be scanned, and neither
 * answers a question you ask while working. They keep their popovers; only the
 * trigger moved.
 *
 * Tasks lived in More from D1 until the ideas round, when it became the fifth
 * view key (`Ctrl+5`). More holds no view now, only visits - but the rule that
 * More lights while the current view has no key of its own stays, derived from
 * DECK_VIEWS, so a view demoted here again is covered without remembering to.
 */
export function ToolCluster(): JSX.Element {
    const openSettings = useSettings((s) => s.openSettings)
    // A view with no key of its own is reached through More, so while it is
    // the view the More key is where you are: it takes the view keys'
    // underline, or nothing on the deck would say where you are. Off with no
    // project, like the view keys. Every view has a key today, so this is
    // dormant - kept as the rule rather than a special case for one view.
    const view = useStore((s) => s.view)
    const projects = useStore((s) => s.projects)
    const moreView = DECK_VIEWS.some((v) => v.view === view) ? null : view
    const moreIsHere = moreView !== null && viewKeysLive(projects)
    const moreName = moreView ? moreView[0].toUpperCase() + moreView.slice(1) : ""
    const [scriptsOpen, setScriptsOpen] = useState(false)
    const [contextOpen, setContextOpen] = useState(false)
    // A report is a fact, not an agent blocked on you: the NEW word, never the
    // accent and never a dot (dots are session status).
    const ideas = useIdeasStatus()
    const ideasNew = !!ideas?.unreadReportId
    const ideasLabel = ideas?.running ? "Ideas — generating" : ideasNew ? "Ideas — new report" : "Ideas"

    // Esc closes an open deck popover. Capture phase, like the Activity drawer,
    // so a focused terminal does not swallow it - and the drawer's own Esc
    // stands down while a popover is open, so one Esc closes one layer.
    const popoverOpen = scriptsOpen || contextOpen
    useEffect(() => {
        if (!popoverOpen) return
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== "Escape") return
            if (document.querySelector('[role="dialog"], .modal-backdrop, .switcher-backdrop')) return
            e.preventDefault()
            e.stopPropagation()
            setScriptsOpen(false)
            setContextOpen(false)
        }
        window.addEventListener("keydown", onKey, true)
        return () => window.removeEventListener("keydown", onKey, true)
    }, [popoverOpen])

    const overflow = (e: React.MouseEvent): void => {
        const s = useStore.getState()
        contextMenu(e, [
            { label: "Agent context files", onClick: () => setContextOpen(true) },
            { label: "AI usage", onClick: () => s.setUsageOpen(true) },
            { label: ideasLabel, onClick: () => s.setIdeasOpen(true) },
            { label: "Activity", onClick: () => s.setActivityOpen(true) },
            { separator: true },
            { label: "Keyboard shortcuts (F1)", onClick: () => s.setShortcutsOpen(true) },
            { label: "Glossary (Shift+F1)", onClick: () => useGlossary.getState().setOpen(true) }
        ])
    }

    return (
        <div className="deck-tools">
            <div className="deck-tasks-wrap">
                {/* "Scripts", not "Tasks": this popover runs package.json scripts
                    and saved shell commands, while the Tasks view is the agent
                    task board. They sat on the SAME bar under the same word and
                    the same `list` icon, ~250px apart, meaning two unrelated
                    things. The glyph moved off `play` for the same reason: that
                    triangle is "Run project" on the topbar, and no glyph carries
                    two meanings. */}
                <IconButton
                    className="deck-tool"
                    tip="Scripts & saved commands"
                    tipPos="top"
                    onClick={() => setScriptsOpen((v) => !v)}
                >
                    <Icon name="scrollText" size={16} />
                </IconButton>
                {scriptsOpen && (
                    <>
                        <div className="menu-backdrop" onClick={() => setScriptsOpen(false)} />
                        <DeckPopover>
                            <TaskRunner />
                        </DeckPopover>
                    </>
                )}
            </div>
            <IconButton
                className="deck-tool"
                tip="Settings"
                tipPos="top"
                onClick={() => openSettings()}
            >
                <Icon name="settings" size={16} />
            </IconButton>
            {/* The context-files popover is anchored to this cluster rather than
                to the row of the menu that opened it: the menu is gone by the
                time the popover paints, and a popover with no anchor would have
                nothing to hang off. Kept on the More button so it opens where
                the click was. */}
            <div className="deck-tasks-wrap">
                {/* A plain button, not IconButton: the accessible name and the tip
                    differ while a report is new. */}
                <button
                    className={"deck-tool" + (ideasNew ? " has-new" : "") + (moreIsHere ? " on" : "")}
                    aria-label={
                        (ideasNew ? "More, new Ideas report" : "More") + (moreIsHere ? ` (${moreName} is open)` : "")
                    }
                    aria-current={moreIsHere ? "page" : undefined}
                    data-tip={
                        (ideasNew ? "More — a new Ideas report is ready" : "More") +
                        (moreIsHere ? ` · you are in ${moreName}` : "")
                    }
                    data-tip-pos="top"
                    onClick={overflow}
                >
                    <Icon name="more" size={16} />
                    {ideasNew && <span className="deck-tool-new">New</span>}
                </button>
                {contextOpen && (
                    <>
                        <div className="menu-backdrop" onClick={() => setContextOpen(false)} />
                        <DeckPopover right>
                            <ContextIndex onClose={() => setContextOpen(false)} />
                        </DeckPopover>
                    </>
                )}
            </div>
        </div>
    )
}

/**
 * A deck popover, kept inside the window. The CSS anchor (`left: 0`, or
 * `right: 0` for a tool at the bar's end) is a guess about where the button
 * sits; the measured shift is what makes it true at every window width.
 */
function DeckPopover({ right = false, children }: { right?: boolean; children: React.ReactNode }): JSX.Element {
    const ref = useRef<HTMLDivElement>(null)
    const dx = useViewportClamp(ref)
    return (
        <div
            ref={ref}
            className={"deck-popover" + (right ? " deck-popover-right" : "")}
            style={dx ? { transform: `translateX(${dx}px)` } : undefined}
            onClick={(e) => e.stopPropagation()}
        >
            {children}
        </div>
    )
}
