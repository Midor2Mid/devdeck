import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { MRU_OVERLAY_DELAY_MS, mruRows, parentFolder } from "../mruOverlay"
import { ProjectChip } from "./ProjectChip"
import { UnreadMark } from "./UnreadMark"
import { useProjectUnread } from "./useProjectUnread"

/**
 * The Ctrl+Shift+K walk, made visible: the Alt+Tab idiom. While the chord is
 * held the selection advances on each K; releasing Ctrl lands it, Esc drops it
 * (both in App.tsx's key handlers - this component only paints).
 *
 * It appears only after the chord has been held for `MRU_OVERLAY_DELAY_MS`, so
 * the one-tap flip to the previous project - the commonest use - never flashes
 * a list. Not interactive: it is a readout of a keyboard gesture, and a pointer
 * target that exists only while two keys are held is not one anybody can aim at.
 */
export function MruOverlay(): JSX.Element | null {
    // A boolean out of the selector, so the delay timer restarts per walk and
    // not per tap - the cycle object is replaced on every K.
    const cycling = useStore((s) => s.projectCycle !== null)
    const [shown, setShown] = useState(false)
    useEffect(() => {
        if (!cycling) {
            setShown(false)
            return
        }
        const t = setTimeout(() => setShown(true), MRU_OVERLAY_DELAY_MS)
        return () => clearTimeout(t)
    }, [cycling])
    return cycling && shown ? <MruList /> : null
}

function MruList(): JSX.Element | null {
    const cycle = useStore((s) => s.projectCycle)
    const projects = useStore((s) => s.projects)
    const activeId = useStore((s) => s.activeId)
    const unread = useProjectUnread()
    const selRef = useRef<HTMLDivElement>(null)
    const { rows, selected } = cycle ? mruRows(cycle.order, cycle.index, projects) : { rows: [], selected: null }
    useEffect(() => {
        selRef.current?.scrollIntoView({ block: "nearest" })
    }, [selected])
    if (!cycle || rows.length === 0) return null
    return (
        <div className="mru-overlay" role="presentation">
            <div
                className="mru-box"
                role="listbox"
                aria-label="Recent projects - release Ctrl to switch, Esc to stay"
                aria-activedescendant={selected !== null ? "mru-" + rows[selected].id : undefined}
            >
                {rows.map((p, i) => {
                    const parent = parentFolder(p.path)
                    const current = p.id === activeId
                    return (
                        <div
                            key={p.id}
                            id={"mru-" + p.id}
                            ref={i === selected ? selRef : undefined}
                            className={"mru-row" + (i === selected ? " sel" : "")}
                            role="option"
                            aria-selected={i === selected}
                        >
                            <ProjectChip project={p} size="sm" />
                            <span className="mru-name">{p.name}</span>
                            {parent && <span className="mru-parent">{parent}</span>}
                            {/* A word, not a mark: it is where you already are,
                                which the walk wraps back round to. */}
                            {current && <span className="mru-current">current</span>}
                            <UnreadMark count={current ? 0 : (unread[p.id] ?? 0)} scope="project" />
                        </div>
                    )
                })}
                <div className="mru-foot">Release Ctrl to switch · Esc to stay</div>
            </div>
        </div>
    )
}
