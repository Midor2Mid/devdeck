import { useStore, SHELL } from "../store"
import { useKeyStatus } from "../keyStatus"
import { Icon } from "./Icon"
import { useSettings } from "../settings"
import { tabBadges } from "../tabStrip"

/**
 * The header over one terminal pane: its status dot and its own name, then a
 * few actions. Shared by a Grid card and by each pane of a split tab, where the
 * tab's single name and single dot cannot say which pane is which (an agent
 * beside a dev server read as two identical terminals).
 *
 * Not shown over a lone pane: the tab already names it, and a header there
 * would only take a row from the terminal.
 *
 * Every action is a real button - the Grid card's were clickable spans that a
 * keyboard could not reach.
 */
export function PaneHead({
    termId,
    name,
    onOpen,
    onFocus
}: {
    termId: string
    /** The pane's own name (`paneName`), not its tab's. */
    name: string
    /** Grid only: show this pane in the Tabs view. */
    onOpen?: () => void
    /** A press on the header (not a button) focuses its pane, as one on the terminal does. */
    onFocus?: () => void
}): JSX.Element {
    const agentId = useStore((s) => s.termAgents[termId] ?? SHELL)
    const status = useStore((s) => s.agentStatus[termId] ?? "idle")
    const zoomed = useStore((s) => s.zoomedPane === termId)
    const toggleZoomPane = useStore((s) => s.toggleZoomPane)
    const requestClosePane = useStore((s) => s.requestClosePane)
    const keyStatusOf = useKeyStatus()
    const preset = useSettings((s) => s.agents.find((a) => a.id === agentId))
    const isAgent = agentId !== SHELL
    // The same derivation the deck key and the tab dot use, one pane at a time.
    const paneStatus = keyStatusOf({ termId, status })
    const dead = !isAgent && paneStatus === "not-running"

    return (
        <div
            className="pane-head"
            onMouseDown={(e) => {
                if (!(e.target as HTMLElement).closest("button")) onFocus?.()
            }}
        >
            <span
                className={
                    "tab-dot " + (isAgent ? "claude status-" + paneStatus : "shell" + (dead ? " status-not-running" : ""))
                }
            />
            <span className="pane-head-name">
                {name}
            </span>
            {/* The tabs' rule: the agent's badge when the name no longer says it. */}
            {isAgent &&
                preset &&
                tabBadges(name, [preset]).map((b) => (
                    <span key={b} className="agent-badge sm pane-head-badge">
                        {b}
                    </span>
                ))}
            {onOpen ? (
                <button
                    type="button"
                    className="pane-head-act"
                    aria-label={`Open ${name} in Tabs view`}
                    data-tip="Open in Tabs view"
                    onClick={onOpen}
                >
                    <Icon name="tabs" size={12} />
                </button>
            ) : (
                <button
                    type="button"
                    className="pane-head-act"
                    aria-label={zoomed ? "Back to the split" : `Zoom ${name}`}
                    aria-pressed={zoomed}
                    // No chord in the tip: Ctrl+Shift+Z acts on the FOCUSED
                    // pane, which this one may not be.
                    data-tip={zoomed ? "Back to the split" : "Zoom this pane"}
                    onClick={() => {
                        // Focus first, so the zoomed pane is the one the keys,
                        // the ring and the bright name belong to.
                        onFocus?.()
                        toggleZoomPane(termId)
                    }}
                >
                    <Icon name={zoomed ? "collapse" : "expand"} size={12} />
                </button>
            )}
            <button
                type="button"
                className="pane-head-act"
                aria-label={`Close ${name}`}
                data-tip="Close this pane"
                onClick={() => void requestClosePane(termId)}
            >
                <Icon name="close" size={12} />
            </button>
        </div>
    )
}
