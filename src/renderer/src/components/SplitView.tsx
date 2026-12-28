import { useState } from "react"
import { Allotment } from "allotment"
import { type LayoutNode, type SplitDir, collectLeaves } from "../layout"
import { TerminalPane } from "./TerminalPane"
import { PaneHead } from "./PaneHead"
import { useStore } from "../store"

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

    // The sash position outlives the Allotment: switching to Grid unmounts it,
    // and it came back at 50/50 (audit2 TERMINAL-20). Keyed by the split's
    // own panes, so a different split never inherits another's sizes.
    const sizeKey = node.dir + ":" + nodeKey(node)
    const remembered = splitSizes.get(sizeKey)
    return (
        <Allotment
            vertical={node.dir === "col"}
            proportionalLayout
            defaultSizes={remembered && remembered.length === node.children.length ? remembered : undefined}
            onChange={(sizes) => {
                if (sizes.length === node.children.length && sizes.every((n) => n > 0)) splitSizes.set(sizeKey, sizes)
            }}
        >
            {node.children.map((child) => (
                <Allotment.Pane key={nodeKey(child)} minSize={120}>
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
