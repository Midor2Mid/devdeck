import type { BoardTask } from "../board"
import {
    noSummaryLine,
    nowLine,
    segmentText,
    stripTip,
    tallySegments,
    type NowLine,
    type TallySegment
} from "../boardActivityView"
import type { DeckKeyStatus } from "../deck"
import { Icon } from "./Icon"
import { StatusFlag } from "./StatusFlag"

/** The now line's body for one card (spec §4.3-§4.5). */
function ActivityNow({ line, status }: { line: NowLine; status: DeckKeyStatus | undefined }): JSX.Element | null {
    const flag = line.kind !== "working" && line.flag && status ? <StatusFlag status={status} /> : null
    if (line.kind === "empty") {
        return (
            <div className="board-activity-now">
                {flag}
                <span className="board-activity-text board-activity-quiet">No tool calls yet</span>
            </div>
        )
    }
    if (line.kind === "last") {
        if (!flag && !line.text) return null
        return (
            <div className="board-activity-now">
                {flag}
                {line.text && <span className="board-activity-text board-activity-quiet">Last: {line.text}</span>}
            </div>
        )
    }
    return (
        <div className="board-activity-now" data-tip={line.tip}>
            {line.mark && <Icon name={line.mark} size={11} />}
            <span className="board-activity-text">{line.text}</span>
            {line.quiet && <span className="board-activity-since">{line.quiet}</span>}
        </div>
    )
}

/**
 * The tally line (spec §4.6). Separated by a gap, never a glyph: at the
 * minimum card width it wraps, and a `·` would land at a line's edge. Passed
 * and failed differ by word and by tick/cross before they differ by ink.
 */
function ActivityTally({ segments, partial }: { segments: TallySegment[]; partial: boolean }): JSX.Element {
    return (
        <div className="board-activity-tally">
            {segments.map((seg) => {
                if (seg.kind === "files" || seg.kind === "commands") {
                    return (
                        <span key={seg.kind} className={"board-tally-seg" + (partial ? " board-tally-floor" : "")}>
                            <span className="board-tally-num">{seg.n}</span> {seg.words}
                        </span>
                    )
                }
                if (seg.kind === "check") {
                    const tone = seg.result === "passed" ? " ok" : seg.result === "failed" ? " failed" : " none"
                    return (
                        <span key="check" className={"board-tally-seg board-tally-check" + tone}>
                            {seg.result && <Icon name={seg.result === "passed" ? "check" : "close"} size={10} />}
                            {seg.text}
                        </span>
                    )
                }
                return (
                    <span key={seg.kind} className="board-tally-seg" data-tip={seg.kind === "elapsed" ? seg.tip : undefined}>
                        {segmentText(seg)}
                    </span>
                )
            })}
        </div>
    )
}

/**
 * A card's activity strip, above the notes so an opened note cannot push it
 * out of sight. Doing shows a now line and the tally; Review, Done and a Todo
 * card that already ran show the tally alone. A missing summary in Doing says
 * which absence it is; elsewhere it shows nothing, because a card dispatched
 * before this feature never gets one and a line saying so would be noise.
 *
 * Not aria-live: a dozen cards updating every 2 s would talk over the user.
 */
export function CardActivity({
    task,
    status,
    agentCommand,
    now
}: {
    task: BoardTask
    status: DeckKeyStatus | undefined
    /** The dispatched preset's command; undefined when that preset is gone. */
    agentCommand: string | undefined
    now: number
}): JSX.Element | null {
    const a = task.activity
    if (task.column === "doing" && !a) {
        const line = noSummaryLine(task, agentCommand, status)
        return (
            <div className="board-activity">
                <div className="board-activity-absent" data-tip={line.tip}>
                    {line.text}
                </div>
            </div>
        )
    }
    if (!a || !task.dispatchedAt) return null
    return (
        <div className="board-activity" data-tip={stripTip(a, now)}>
            {task.column === "doing" && <ActivityNow line={nowLine(a, status, now)} status={status} />}
            <ActivityTally segments={tallySegments(a, task.column, task.dispatchedAt, now)} partial={a.partial} />
        </div>
    )
}
