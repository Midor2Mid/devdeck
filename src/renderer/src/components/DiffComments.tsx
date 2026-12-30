import { useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "../store"
import { useCommentQueue, queueKey, NO_COMMENTS } from "../diffCommentQueue"
import { parseDiffRows, isCommentable, citeRows, type DiffComment, type DiffRow } from "../diffComments"
import { cleanText } from "../../../shared/safeText"
import { isDiffHeader, gutterDigits, sliceDiffRows, DIFF_ROW_CAP, DIFF_ROW_STEP } from "../changesView"

/**
 * The diff of one file, where a click on a line (shift-click for a range)
 * opens a comment box. Queued comments are drawn under the lines they cite.
 */
export function CommentableDiff({ cwd, path, patch }: { cwd: string; path: string; patch: string }): JSX.Element {
    const rows = useMemo(() => parseDiffRows(patch), [patch])
    // Select the stable list (or undefined) and default outside the selector:
    // `?? []` inside it would be a fresh array every render.
    const queued = useCommentQueue((s) => s.byDir[queueKey(cwd)]) ?? NO_COMMENTS
    const add = useCommentQueue((s) => s.add)
    const [anchor, setAnchor] = useState<number | null>(null)
    const [end, setEnd] = useState<number | null>(null)
    const [draft, setDraft] = useState("")
    // The row cap belongs to the file it was raised on: another file opens at
    // the cap, derived in render rather than reset by an effect, which would
    // mount the old count for one render first. (Going back to the file last
    // expanded keeps its count.)
    const [more, setMore] = useState({ path, cap: DIFF_ROW_CAP })
    const cap = more.path === path ? more.cap : DIFF_ROW_CAP

    // A comment is drawn inline only while its first quoted line is still the
    // row it was made on. After a refresh the diff may have moved; the comment
    // then lives on in the queue below, but is not pinned to a line it no
    // longer describes.
    const here = useMemo(
        () => queued.filter((c) => c.path === path && rows[c.fromRow]?.text === c.quoted[0]),
        [queued, path, rows]
    )

    if (!patch.trim()) return <div className="diff-empty">No textual diff (binary or no changes).</div>

    const lo = anchor === null ? -1 : Math.min(anchor, end ?? anchor)
    const hi = anchor === null ? -1 : Math.max(anchor, end ?? anchor)
    const commented = new Set<number>()
    for (const c of here) for (let i = c.fromRow; i <= c.toRow; i++) commented.add(i)
    // Mount a prefix, never every row: a 10k-row diff blocked the window for a
    // second. The cut widens to every row a queued comment ends on, so no
    // comment is hidden from the line it cites.
    // The range being composed is kept in too, should removing a comment
    // shrink the cut under it.
    const { shown, hiddenLines } = sliceDiffRows(rows, cap, [...here.map((c) => c.toRow), hi])
    const showMore = (n: number): void => setMore({ path, cap: shown + n })

    const pick = (i: number, shift: boolean): void => {
        if (!isCommentable(rows[i])) return
        // The mouseup that ends a drag-select to copy text is also a click:
        // leave the user's selection alone instead of opening a box over it.
        if (window.getSelection()?.toString()) return
        // A range stays inside one hunk: across a hunk header it would cite
        // lines that are not in the diff and quote the header as a line.
        if (shift && anchor !== null && rows.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).every(isCommentable))
            setEnd(i)
        else {
            setAnchor(i)
            setEnd(null)
        }
    }
    const cancel = (): void => {
        setAnchor(null)
        setEnd(null)
        setDraft("")
    }
    const save = (): void => {
        const where = citeRows(rows, lo, hi)
        if (!where || !cleanText(draft).trim()) return
        const quoted = rows.slice(lo, hi + 1).map((r) => r.text)
        // Cleaned when stored, not only when sent, so the note on screen is the
        // note the agent gets: a pasted control character would otherwise show
        // here and silently vanish from the message.
        add(cwd, { id: crypto.randomUUID(), path, fromRow: lo, toRow: hi, where, quoted, text: cleanText(draft).trim() })
        cancel()
    }

    // The gutter's width follows the widest line number, so a 4-digit file does
    // not push its code out of line with a 2-digit one's.
    const gut = { "--gut-ch": `${gutterDigits(rows)}ch` } as React.CSSProperties
    return (
        <div className="diff" style={gut}>
            {rows.slice(0, shown).map((r, i) => (
                <DiffLine
                    key={i}
                    row={r}
                    selected={i >= lo && i <= hi}
                    commented={commented.has(i)}
                    onPick={(shift) => pick(i, shift)}
                    after={
                        <>
                            {here
                                .filter((c) => c.toRow === i)
                                .map((c) => (
                                    <QueuedComment key={c.id} cwd={cwd} c={c} />
                                ))}
                            {i === hi && (
                                <div className="dc-compose" onClick={(e) => e.stopPropagation()}>
                                    <div className="dc-where">
                                        {path}:{citeRows(rows, lo, hi)}
                                    </div>
                                    <NoteBox
                                        value={draft}
                                        placeholder="Comment for the agent (Enter to add, Shift+Enter for a new line)"
                                        onChange={setDraft}
                                        onEnter={save}
                                        onEscape={cancel}
                                    />
                                    <div className="dc-actions">
                                        <button className="btn-min" disabled={!draft.trim()} onClick={save}>
                                            Add comment
                                        </button>
                                        <button className="btn-min" onClick={cancel}>
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            )}
                        </>
                    }
                />
            ))}
            {hiddenLines > 0 && (
                <div className="diff-more">
                    <span>
                        {hiddenLines.toLocaleString()} more {hiddenLines === 1 ? "line" : "lines"} not shown
                    </span>
                    {hiddenLines > DIFF_ROW_STEP && (
                        <button className="btn-min" onClick={() => showMore(DIFF_ROW_STEP)}>
                            Show {DIFF_ROW_STEP.toLocaleString()} more
                        </button>
                    )}
                    <button className="btn-min" onClick={() => showMore(Infinity)}>
                        Show all
                    </button>
                </div>
            )}
        </div>
    )
}

const CLASS: Record<DiffRow["kind"], string> = {
    add: "d-add",
    del: "d-del",
    ctx: "d-ctx",
    hunk: "d-hunk",
    meta: "d-meta"
}

function DiffLine(props: {
    row: DiffRow
    selected: boolean
    commented: boolean
    onPick: (shift: boolean) => void
    after: JSX.Element
}): JSX.Element {
    const { row, selected, commented } = props
    const can = isCommentable(row)
    // Hidden, not dropped: comments cite rows by index into the parsed patch.
    if (isDiffHeader(row)) return props.after
    return (
        <>
            <div
                className={
                    "d-line " +
                    CLASS[row.kind] +
                    (can ? " d-can" : "") +
                    (selected ? " d-sel" : "") +
                    (commented ? " d-commented" : "")
                }
                onClick={can ? (e) => props.onPick(e.shiftKey) : undefined}
            >
                <span className="d-gut" aria-hidden="true">
                    {row.oldLine ?? ""}
                </span>
                <span className="d-gut" aria-hidden="true">
                    {row.newLine ?? ""}
                </span>
                {row.text || " "}
            </div>
            {props.after}
        </>
    )
}

/**
 * A comment box: Enter submits, Shift+Enter is a new line, Escape cancels.
 *
 * Escape is caught with a NATIVE listener on the textarea. The Modal closes on
 * Escape from a native listener on its own element, which runs before React's
 * root-level handlers, so a React onKeyDown stopPropagation would be too late
 * and Escape would close the whole Changes window with the draft in it.
 */
function NoteBox(props: {
    value: string
    placeholder?: string
    onChange: (v: string) => void
    onEnter: () => void
    onEscape: () => void
    onBlur?: () => void
}): JSX.Element {
    const ref = useRef<HTMLTextAreaElement>(null)
    const escRef = useRef(props.onEscape)
    escRef.current = props.onEscape
    useEffect(() => {
        const el = ref.current
        if (!el) return
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== "Escape") return
            e.stopPropagation()
            escRef.current()
        }
        el.addEventListener("keydown", onKey)
        return () => el.removeEventListener("keydown", onKey)
    }, [])
    return (
        <textarea
            ref={ref}
            autoFocus
            rows={2}
            value={props.value}
            placeholder={props.placeholder}
            onChange={(e) => props.onChange(e.target.value)}
            onBlur={props.onBlur}
            onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    props.onEnter()
                }
            }}
        />
    )
}

/** One queued comment, editable in place and removable. */
function QueuedComment({ cwd, c }: { cwd: string; c: DiffComment }): JSX.Element {
    const update = useCommentQueue((s) => s.update)
    const remove = useCommentQueue((s) => s.remove)
    const [editing, setEditing] = useState(false)
    const [text, setText] = useState(c.text)
    const commit = (): void => {
        const clean = cleanText(text).trim()
        if (clean) update(cwd, c.id, clean)
        setEditing(false)
    }
    return (
        <div className="dc-note" onClick={(e) => e.stopPropagation()}>
            <span className="dc-where">
                {c.path}:{c.where}
            </span>
            {editing ? (
                <NoteBox
                    value={text}
                    onChange={setText}
                    onEnter={commit}
                    onBlur={commit}
                    onEscape={() => {
                        setText(c.text)
                        setEditing(false)
                    }}
                />
            ) : (
                <span className="dc-text">{c.text}</span>
            )}
            <span className="dc-actions">
                {!editing && (
                    <button className="btn-min" onClick={() => setEditing(true)}>
                        edit
                    </button>
                )}
                <button className="btn-min" onClick={() => remove(cwd, c.id)} aria-label={`Remove comment on ${c.path}:${c.where}`}>
                    remove
                </button>
            </span>
        </div>
    )
}

/**
 * The queue across every file of this diff, and the one action that sends it.
 * Shown only while something is queued or a send has something to say.
 */
export function CommentQueueBar({ cwd }: { cwd: string }): JSX.Element | null {
    const queued = useCommentQueue((s) => s.byDir[queueKey(cwd)]) ?? NO_COMMENTS
    const remove = useCommentQueue((s) => s.remove)
    const clear = useCommentQueue((s) => s.clear)
    const send = useStore((s) => s.sendDiffComments)
    // Stable slices; the pane list is derived from them below, not in a selector.
    const termAgents = useStore((s) => s.termAgents)
    const termCwd = useStore((s) => s.termCwd)
    const [picked, setPicked] = useState("")
    const [note, setNote] = useState("")
    const [needPick, setNeedPick] = useState(false)

    const paneHold = useStore((s) => s.paneHold)
    const spawnSeq = useStore((s) => s.spawnSeq)
    const tabsByProject = useStore((s) => s.tabsByProject)
    const panes = useMemo(
        () => useStore.getState().diffCommentPanes(),
        // What diffCommentPanes reads, listed so the picker follows panes
        // opening, closing, being held and changing directory. The send
        // re-checks at the click regardless.
        [termAgents, termCwd, paneHold, spawnSeq, tabsByProject]
    )
    const here = useMemo(
        () => panes.filter((p) => p.live !== false && queueKey(p.cwd) === queueKey(cwd)),
        [panes, cwd]
    )

    // A note describes the last send attempt. Once the queue changes it would
    // read as a claim about the comments now showing ("Sent to …" beside an
    // unsent one), so it goes with the change.
    const count = queued.length
    const lastCount = useRef(count)
    useEffect(() => {
        if (lastCount.current === count) return
        lastCount.current = count
        if (count > 0) {
            setNote("")
            setNeedPick(false)
        }
    }, [count])

    if (!queued.length && !note) return null

    const onSend = (): void => {
        const res = send(cwd, picked || undefined)
        if (res.ok) {
            setNeedPick(false)
            setPicked("")
            setNote(`Sent to ${res.label}.` + (res.reopened ? " Its card moved back to Doing." : ""))
            return
        }
        if (res.reason === "pick") {
            setNeedPick(true)
            setNote("More than one agent is working here. Choose which one gets the comments.")
        } else if (res.reason === "gone") {
            setNeedPick(true)
            setPicked("")
            setNote("That agent pane has closed. Choose another, or open one. Nothing was sent.")
        } else if (res.reason === "idle") {
            setNote("The agent in this folder is not running. Resume or restart it, then send. Your comments are kept.")
        } else if (res.reason === "none") {
            setNote("No agent pane is open in this folder. Open one, then send. Your comments are kept.")
        }
    }

    return (
        <div className="dc-queue">
            <span className="ch-ai-label">Comments</span>
            {queued.length > 0 && (
                <span className="dc-list">
                    {queued.map((c) => (
                        <span key={c.id} className="dc-chip" data-tip={`${c.path}:${c.where} — ${c.text}`}>
                            {c.path.split("/").pop()}:{c.where}
                            <button
                                className="dc-x"
                                onClick={() => remove(cwd, c.id)}
                                aria-label={`Remove comment on ${c.path}:${c.where}`}
                            >
                                ×
                            </button>
                        </span>
                    ))}
                </span>
            )}
            <span className="spacer" style={{ flex: 1 }} />
            {note && <span className="ch-note">{note}</span>}
            {needPick && here.length > 1 && (
                <label className="ch-ai-agent">
                    to
                    <select value={picked} onChange={(e) => setPicked(e.target.value)}>
                        <option value="">Choose an agent…</option>
                        {here.map((p) => (
                            <option key={p.termId} value={p.termId}>
                                {p.label}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {queued.length > 0 && (
                <>
                    <button className="btn-min" onClick={() => clear(cwd)}>
                        clear
                    </button>
                    <button
                        className="btn-min"
                        disabled={needPick && here.length > 1 && !picked}
                        onClick={onSend}
                        data-tip="Send every queued comment to the agent working here, as one message"
                    >
                        Send to agent ({queued.length})
                    </button>
                </>
            )}
        </div>
    )
}
