import { useEffect, useId, useRef, useState } from "react"
import { Allotment, type AllotmentHandle } from "allotment"
import { type LayoutNode, type SplitDir, collectLeaves } from "../layout"
import { TerminalPane } from "./TerminalPane"
import { PaneHead } from "./PaneHead"
import { useStore } from "../store"
import { arrowAlong, arrowOf, moveSash, PANE_MIN, sashForArrow, sashPercent, SASH_STEP, type Arrow } from "../splitKeys"

/** Stable React key for a subtree: its terminal ids in order. */
/** Last sash sizes per split, for the session (memory only). */
const splitSizes = new Map<string, number[]>()

function nodeKey(node: LayoutNode): string {
    return node.kind === "leaf" ? node.termId : "s:" + collectLeaves(node).join(",")
}

/** 4-way directional drop target shown over a pane while a tab is being dragged. */
function PaneDropZones({
    onDrop
}: {
    onDrop: (dir: SplitDir, side: "before" | "after") => void
}): JSX.Element {
    const [zone, setZone] = useState<string | null>(null)
    const mk = (key: string, dir: SplitDir, side: "before" | "after", cls: string): JSX.Element => (
        <div
            className={"drop-zone " + cls + (zone === key ? " on" : "")}
            onDragOver={(e) => {
                e.preventDefault()
                setZone(key)
            }}
            onDragLeave={() => setZone((z) => (z === key ? null : z))}
            onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onDrop(dir, side)
                setZone(null)
            }}
        />
    )
    return (
        <div className="drop-zones">
            {mk("l", "row", "before", "dz-left")}
            {mk("r", "row", "after", "dz-right")}
            {mk("t", "col", "before", "dz-top")}
            {mk("b", "col", "after", "dz-bottom")}
        </div>
    )
}

interface Props {
    node: LayoutNode
    projectId: string
    cwd: string
    /** The tab this tree belongs to (set only for the Tabs layout) - enables drag-to-split. */
    tabId?: string
    /** The pane blown up over the stage, already validated by the caller. */
    zoomedPane?: string
    /** Set for every leaf under a split: only there does focus need marking. */
    inSplit?: boolean
    /** Each pane's own name (`paneName`), for the header a split's panes get. */
    paneNames?: Record<string, string>
}

/** Recursively renders a tab's layout tree: leaves are terminals, splits nest Allotment. */
export function SplitView({ node, projectId, cwd, tabId, zoomedPane, inSplit, paneNames }: Props): JSX.Element {
    const activePane = useStore((s) => s.activePaneByProject[projectId])
    const initialCommand = useStore((s) =>
        node.kind === "leaf" ? s.termInit[node.termId] : undefined
    )
    const focusPane = useStore((s) => s.focusPane)
    const draggingTabId = useStore((s) => s.draggingTabId)
    const moveTabToPane = useStore((s) => s.moveTabToPane)

    if (node.kind === "leaf") {
        // Show drop zones only when dragging a *different* tab onto this tab's panes.
        const showZones = !!draggingTabId && !!tabId && draggingTabId !== tabId
        const termId = node.termId
        // A split's panes each get a header naming them; a lone pane does not
        // (its tab names it), and a Grid card draws its own.
        const headName = inSplit ? paneNames?.[termId] : undefined
        return (
            <div
                className={
                    "pane-host" +
                    (zoomedPane === termId ? " pane-zoomed" : "") +
                    (inSplit ? " in-split" : "") +
                    (headName ? " with-head" : "")
                }
                // Where TerminalView's find bar goes while this pane is the one
                // searched: under its header, not over a neighbour's buttons.
                data-find-host={headName ? termId : undefined}
            >
                {headName && (
                    <PaneHead termId={termId} name={headName} onFocus={() => focusPane(projectId, termId)} />
                )}
                {/* key={termId} is load-bearing: TerminalPane's xterm/pty attach
                    effect is mount-once, so without it React reuses the instance
                    across a project switch and the pane keeps rendering (and
                    typing into) the previous project's session. */}
                <TerminalPane
                    key={termId}
                    termId={termId}
                    initialCommand={initialCommand}
                    cwd={cwd}
                    focused={termId === activePane}
                    onFocus={(id) => focusPane(projectId, id)}
                />
                {showZones && (
                    <PaneDropZones
                        onDrop={(dir, side) =>
                            moveTabToPane(projectId, draggingTabId as string, termId, dir, side)
                        }
                    />
                )}
            </div>
        )
    }

    return (
        <SplitNode
            node={node}
            projectId={projectId}
            cwd={cwd}
            tabId={tabId}
            zoomedPane={zoomedPane}
            paneNames={paneNames}
        />
    )
}

/**
 * Each split's divider mover, keyed by the split's root element, so the pane
 * chord (Ctrl+Alt+Shift+arrows, `resizeFromPane`) can reach the split around
 * the focused pane without the panes knowing about it.
 */
const resizers = new WeakMap<Element, (sash: number, sign: 1 | -1) => void>()
/** Sashes already given their keyboard handler. Allotment owns the elements. */
const wired = new WeakSet<Element>()

/** This split's own children, in on-screen order (Allotment may append out of order). */
function ownParts(root: Element, dir: SplitDir): { views: HTMLElement[]; sashes: HTMLElement[] } {
    const along = (el: HTMLElement): number => {
        const r = el.getBoundingClientRect()
        return dir === "row" ? r.left : r.top
    }
    const sort = (els: HTMLElement[]): HTMLElement[] => els.sort((a, b) => along(a) - along(b))
    return {
        views: sort([...root.querySelectorAll<HTMLElement>(":scope > .split-view-container > .split-view-view")]),
        sashes: sort([...root.querySelectorAll<HTMLElement>(":scope > * > .sash")])
    }
}

function measure(views: HTMLElement[], dir: SplitDir): number[] {
    return views.map((v) => (dir === "row" ? v.offsetWidth : v.offsetHeight))
}

/**
 * Move the divider of the split nearest `termId`'s pane, in `arrow`'s
 * direction. Walks out from the pane until a split runs along the arrow; a
 * pane with no such split around it does nothing. Returns whether it moved.
 */
export function resizeFromPane(termId: string, arrow: Arrow): boolean {
    let el: Element | null = document.querySelector(`[data-term-id="${CSS.escape(termId)}"]`)
    while (el) {
        const view: Element | null = el.closest(".split-view-view")
        const root = view?.parentElement?.parentElement
        if (!view || !root?.classList.contains("split-view")) return false
        const dir: SplitDir = root.classList.contains("split-view-vertical") ? "col" : "row"
        const resize = resizers.get(root)
        if (resize && arrowAlong(dir, arrow)) {
            const { views } = ownParts(root, dir)
            const hit = sashForArrow(dir, views.indexOf(view as HTMLElement), views.length, arrow)
            if (hit) {
                resize(hit.sash, hit.sign)
                return true
            }
        }
        el = root.parentElement
    }
    return false
}

/** One split: an Allotment whose dividers are keyboard separators. */
function SplitNode({
    node,
    projectId,
    cwd,
    tabId,
    zoomedPane,
    paneNames
}: Omit<Props, "node" | "inSplit"> & { node: Extract<LayoutNode, { kind: "split" }> }): JSX.Element {
    const handle = useRef<AllotmentHandle>(null)
    const id = useId()
    const dir = node.dir

    // The sash position outlives the Allotment: switching to Grid unmounts it,
    // and it came back at 50/50 (audit2 TERMINAL-20). Keyed by the split's
    // own panes, so a different split never inherits another's sizes.
    const sizeKey = node.dir + ":" + nodeKey(node)
    const remembered = splitSizes.get(sizeKey)

    // Allotment draws its sashes itself, so they are dressed after it has:
    // a separator with a name, a value and an orientation, in the Tab order.
    const dress = (): void => {
        const root = document.getElementById(id)
        if (!root) return
        const { views, sashes } = ownParts(root, dir)
        const sizes = measure(views, dir)
        const move = (sash: number, sign: 1 | -1): void => {
            const now = measure(ownParts(root, dir).views, dir)
            const total = now.reduce((n, x) => n + x, 0)
            const next = moveSash(now, sash, sign * Math.round(total * SASH_STEP), PANE_MIN)
            if (next.some((n, i) => n !== now[i])) handle.current?.resize(next)
        }
        resizers.set(root, move)
        sashes.forEach((sash, i) => {
            sash.tabIndex = 0
            sash.setAttribute("role", "separator")
            // A divider between side-by-side panes is a vertical line.
            sash.setAttribute("aria-orientation", dir === "row" ? "vertical" : "horizontal")
            sash.setAttribute("data-axis-label", dir === "row" ? "Resize the panes left and right" : "Resize the panes above and below")
            sash.setAttribute("aria-valuemin", "0")
            sash.setAttribute("aria-valuemax", "100")
            sash.setAttribute("aria-valuenow", String(sashPercent(sizes, i)))
            if (wired.has(sash)) return
            wired.add(sash)
            // Wired once per element, so everything the handler needs is read
            // at the keypress, not closed over from this first dress: a
            // rearrange can flip the split's direction (and Allotment keeps
            // the sash), and panes come and go.
            sash.addEventListener("keydown", (e) => {
                const arrow = arrowOf(e.key)
                if (!arrow || e.altKey || e.ctrlKey || e.metaKey) return
                const owner = sash.parentElement?.parentElement
                if (!owner?.classList.contains("split-view")) return
                const nowDir: SplitDir = owner.classList.contains("split-view-vertical") ? "col" : "row"
                const resize = resizers.get(owner)
                if (!resize || !arrowAlong(nowDir, arrow)) return
                e.preventDefault()
                e.stopPropagation()
                const at = ownParts(owner, nowDir).sashes.indexOf(sash)
                if (at >= 0) resize(at, arrow === "right" || arrow === "down" ? 1 : -1)
            })
        })
        label()
    }
    /**
     * Name every divider of the tab, numbered when there is more than one: a
     * 3-pane tab's two dividers (one split of three, or a split inside a
     * split) otherwise announce the same name. Counted over the whole tab, not
     * this split, so it is run from every split's dress and agrees each time.
     */
    const label = (): void => {
        let top = document.getElementById(id)
        while (top?.parentElement?.closest(".split-view")) top = top.parentElement.closest(".split-view") as HTMLElement
        if (!top) return
        const all = [...top.querySelectorAll<HTMLElement>(".sash[role=separator]")]
        all.forEach((sash, i) => {
            const axis = sash.getAttribute("data-axis-label") ?? "Resize the panes"
            sash.setAttribute("aria-label", all.length > 1 ? `${axis} (${i + 1} of ${all.length})` : axis)
        })
    }
    const dressRef = useRef(dress)
    dressRef.current = dress
    // After every render: a pane added or closed adds or drops a sash.
    useEffect(() => {
        const raf = requestAnimationFrame(() => dressRef.current())
        return () => cancelAnimationFrame(raf)
    })

    return (
        <Allotment
            ref={handle}
            id={id}
            vertical={node.dir === "col"}
            proportionalLayout
            defaultSizes={remembered && remembered.length === node.children.length ? remembered : undefined}
            onChange={(sizes) => {
                if (sizes.length === node.children.length && sizes.every((n) => n > 0)) splitSizes.set(sizeKey, sizes)
                dressRef.current()
            }}
        >
            {node.children.map((child) => (
                <Allotment.Pane key={nodeKey(child)} minSize={PANE_MIN}>
                    <SplitView
                        node={child}
                        projectId={projectId}
                        cwd={cwd}
                        tabId={tabId}
                        zoomedPane={zoomedPane}
                        inSplit
                        paneNames={paneNames}
                    />
                </Allotment.Pane>
            ))}
        </Allotment>
    )
}
