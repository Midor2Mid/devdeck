import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { deckFitFor, deriveDeckStrips, measureDeckFit, type DeckFit } from "../deck"
import { ProjectStrip } from "./ProjectStrip"
import { ViewKeys } from "./ViewKeys"
import { DeckWants } from "./DeckWants"
import { ToolCluster } from "./ToolCluster"
import { DeckStatus } from "./DeckStatus"

export function Deck(): JSX.Element {
    // Subscribe to the raw state the derivation reads so the deck re-renders on
    // session/status/project changes (agentSessions() is a getter, not reactive).
    const tabsByProject = useStore((s) => s.tabsByProject)
    const agentStatus = useStore((s) => s.agentStatus)
    const termAgents = useStore((s) => s.termAgents)
    const termNames = useStore((s) => s.termNames)
    const projects = useStore((s) => s.projects)
    const activeId = useStore((s) => s.activeId)
    const agentSessions = useStore((s) => s.agentSessions)
    void tabsByProject
    void agentStatus
    void termAgents
    void termNames

    // Publish the deck's live height as --deck-h, so surfaces that float above
    // it (toasts) clear the whole deck. It is one row or two depending on
    // whether a strip is showing, and a fixed 38px offset put toasts on top of
    // the strip row and the tooltips drawn over it (audit2 CONTROLS-8).
    const deckRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const el = deckRef.current
        if (!el) return
        const root = document.documentElement
        const ro = new ResizeObserver(() => root.style.setProperty("--deck-h", `${el.offsetHeight}px`))
        ro.observe(el)
        return () => {
            ro.disconnect()
            root.style.removeProperty("--deck-h")
        }
    }, [])

    const active = projects.find((p) => p.id === activeId)
    const sessions = agentSessions()

    // Compression by MEASURED overflow of the key row, not by key count
    // (`nextCompression`). A layout effect, so the expanded attempt that
    // overflows is never painted: the re-render it triggers lands before the
    // frame does.
    const stripsRef = useRef<HTMLDivElement>(null)
    // What the row holds. A change means the old measurement is about other
    // keys, so the fit for it starts expanded again (`deckFitFor`).
    // Status too: a status word or badge can widen a key without renaming it.
    const shape = sessions.map((s) => s.termId + "\u0000" + s.sessionName + "\u0000" + s.status).join("\u0001") + "|" + (activeId ?? "")
    const [stored, setStored] = useState<DeckFit>({ shape: "", compressed: false, need: 0 })
    const fit = deckFitFor(stored, shape)
    const fitRef = useRef(fit)
    fitRef.current = fit
    // Measures only when the keys or the mode change, never on every render,
    // and sets a VALUE read from the DOM this fit produced - never an updater
    // that reads the DOM whenever React gets round to it. Both halves are the
    // React #185 fix; `measureDeckFit` says what the old pair did. With these
    // deps a shape settles in at most two commits: expanded, then compressed
    // (whose `need` is the expanded width, so it cannot flip back unless the
    // row itself gets wider - the observer's job).
    useLayoutEffect(() => {
        const el = stripsRef.current
        if (!el) return
        const next = measureDeckFit(fit, { client: el.clientWidth, scroll: el.scrollWidth })
        if (next !== stored) setStored(next)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- on purpose: see above
    }, [shape, fit.compressed])
    // Width changes only. Reads the fit last rendered; nothing set when unchanged.
    useEffect(() => {
        const el = stripsRef.current
        if (!el) return
        const ro = new ResizeObserver(() => {
            const cur = fitRef.current
            const next = measureDeckFit(cur, { client: el.clientWidth, scroll: el.scrollWidth })
            if (next !== cur) setStored(next)
        })
        ro.observe(el)
        return () => ro.disconnect()
    }, [])

    const strips = deriveDeckStrips(sessions, active ? { id: active.id, name: active.name } : undefined, fit.compressed)

    return (
        <div className="deck" ref={deckRef}>
            <div className="deck-strips" ref={stripsRef}>
                {strips.length === 0 ? (
                    // No strip means no active project, which has two causes.
                    // With projects on file but none active, choosing is the
                    // act, so this opens the palette. With no projects at all
                    // the first-run panel's centre CTA is the act; this used to
                    // offer a second, dashed "Open folder…" beside it, and two
                    // buttons for one act made a stranger ask which was real -
                    // so the deck says nothing until there is a choice to make.
                    // Dashed, never accent-filled: one accent per frame.
                    projects.length === 0 ? null : (
                        <button
                            className="deck-empty"
                            onClick={() => useStore.getState().setPaletteOpen(true)}
                        >
                            Choose a project
                        </button>
                    )
                ) : (
                    strips.map((s) => <ProjectStrip key={s.projectId} strip={s} />)
                )}
            </div>
            {/* Left to right, and the order is the point: where am I (the view
                keys) -> what needs me (the wants-you control) -> facts about the
                repo -> tools. It used to put the tools between the keys and the
                facts and the wants-you count at the far end, so the eye had to
                cross the whole bar to find the only number that changes what you
                do next. DOM order is visual order here, so the tab order agrees. */}
            <div className="deck-bar">
                <ViewKeys />
                <DeckWants />
                <DeckStatus />
                <ToolCluster />
            </div>
        </div>
    )
}
