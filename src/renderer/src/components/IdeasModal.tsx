import { useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "../store"
import { useSettings } from "../settings"
import { useIdeasStatus } from "../useIdeasStatus"
import { Modal, ModalBoundary } from "./Modal"
import { IconButton } from "./IconButton"
import { Icon } from "./Icon"
import { Disclosure, IdeaCard } from "./IdeaCard"
import { IdeasStateBlock, NoticeBar } from "./IdeasStates"
import {
    attemptSentence,
    fmtDay,
    ideasViewState,
    latestDecisions,
    laterItems,
    pickerLabel,
    runDetailRows,
    stageRows,
    statusLine,
    noClaude,
    type Attempt
} from "../ideas"
import type { DecisionRec, IdeasListEntry, IdeasReport } from "../../../shared/ideas"

const GENERATE_TIP = "Start a run now. It uses up to 8 Claude sessions on your own plan."
const NO_CLAUDE_TIP = "Needs Claude Code — claude was not found on your PATH"
const NPM_CLAUDE_TIP = "Needs the native Claude Code build — DevDeck couldn't start your npm install of claude"

/**
 * The Ideas report window (More -> Ideas). The body is private and the export
 * is its boundary - see ModalBoundary for why the wrapper is its own component.
 */
export function IdeasModal(): JSX.Element {
    const close = useStore((s) => s.setIdeasOpen)
    return (
        <ModalBoundary
            title="The Ideas window hit an error"
            description="No run was started or stopped by this, no decision was changed, and your terminals and agent sessions are still running."
            onClose={() => close(false)}
        >
            <IdeasBody />
        </ModalBoundary>
    )
}

type Decisions = { readable: boolean; records: DecisionRec[] }

function IdeasBody(): JSX.Element {
    const close = useStore((s) => s.setIdeasOpen)
    const status = useIdeasStatus()
    const [list, setList] = useState<IdeasListEntry[] | null>(null)
    const [dec, setDec] = useState<Decisions | null>(null)
    // undefined: not chosen yet; null: there are no reports.
    const [selId, setSelId] = useState<string | null | undefined>(undefined)
    // The report on screen. It stays while another loads, so picking an older
    // report never blanks the body. `report: null` = get() answered null.
    const [shown, setShown] = useState<{ id: string; report: IdeasReport | null } | null>(null)
    const [attempt, setAttempt] = useState<Attempt | null>(null)
    const [cancelling, setCancelling] = useState(false)
    const [acceptedHere, setAcceptedHere] = useState<Record<string, { id: string; name: string }>>({})
    // Cards already put on a board this session, so a retried Accept never adds a second.
    const [cardsAdded, setCardsAdded] = useState<Record<string, { id: string; name: string }>>({})
    const [detailsOpen, setDetailsOpen] = useState(false)
    const [droppedOpen, setDroppedOpen] = useState(false)
    // Saved-for-later "Show": ideaId -> its report (null = gone), or "loading".
    const [laterShown, setLaterShown] = useState<Record<string, IdeasReport | null | "loading">>({})

    const pinned = useRef(false) // the user picked an older report
    const latestSeen = useRef<string | undefined>(undefined)
    const cancelledByUser = useRef(false)
    const prevRunning = useRef<boolean | undefined>(undefined)
    const markedRead = useRef(new Set<string>())

    const refreshDecisions = (): void => {
        window.api.ideas
            .decisions()
            .then(setDec)
            .catch(() => setDec({ readable: false, records: [] }))
    }

    // On open: the list and the decisions. The selected report follows the list.
    useEffect(() => {
        let live = true
        window.api.ideas
            .list()
            .then((l) => {
                if (!live) return
                setList(l)
                latestSeen.current = l[0]?.id
                setSelId((cur) => (cur === undefined ? (l[0]?.id ?? null) : cur))
            })
            .catch(() => {
                // Unreadable list: say so through the empty states rather than a blank body.
                if (!live) return
                setList([])
                setSelId((cur) => (cur === undefined ? null : cur))
            })
        refreshDecisions()
        return () => {
            live = false
        }
    }, [])

    // Load the selected report; drop an answer that arrives after a newer pick.
    useEffect(() => {
        if (!selId) return
        let live = true
        window.api.ideas
            .get(selId)
            .catch(() => null)
            .then((r) => live && setShown({ id: selId, report: r }))
        return () => {
            live = false
        }
    }, [selId])

    // Mark the new report read once it is actually on screen.
    useEffect(() => {
        const id = shown?.report ? shown.id : undefined
        if (id && id === status?.unreadReportId && !markedRead.current.has(id)) {
            markedRead.current.add(id)
            void window.api.ideas.markRead(id).catch(() => false)
        }
    }, [shown, status?.unreadReportId])

    // A run starting or ending. On the end: refetch, decide what the line says,
    // and follow the new report unless the user is reading an older one.
    useEffect(() => {
        if (!status) return
        const was = prevRunning.current
        prevRunning.current = status.running
        if (was === undefined || was === status.running) return
        if (status.running) {
            // Only the click that started this run survives; any older sentence
            // ("Cancelled…", "stopped without a report") would replace "Generating ideas…".
            setAttempt((a) => (a?.kind === "started" ? a : null))
            return
        }
        const userCancelled = cancelledByUser.current
        cancelledByUser.current = false
        setCancelling(false)
        Promise.all([window.api.ideas.list(), window.api.ideas.decisions()])
            .then(([l, d]) => {
                setList(l)
                setDec(d)
                const newest = l[0]?.id
                const changed = newest !== undefined && newest !== latestSeen.current
                latestSeen.current = newest
                setAttempt((a) => {
                    if (changed) return null
                    if (userCancelled) return { kind: "cancelled" }
                    return a?.kind === "started" ? { kind: "no-report" } : a
                })
                if (changed && !pinned.current) setSelId(newest)
            })
            .catch(() => undefined)
    }, [status])

    const decMap = useMemo(() => latestDecisions(dec?.records ?? []), [dec])
    const report = shown?.report ?? undefined
    const isLatest = !!shown && shown.id === list?.[0]?.id

    const generate = async (): Promise<void> => {
        if (!status || status.running || noClaude(status.claude)) return
        latestSeen.current = list?.[0]?.id
        setAttempt({ kind: "started" })
        try {
            const r = await window.api.ideas.generate()
            if (r && r.ok === true) return
            const reason = r && r.ok === false ? r.reason : undefined
            setAttempt({
                kind: "refused",
                reason:
                    reason === "claude-missing" || reason === "claude-unsupported" || reason === "running" || reason === "locked"
                        ? reason
                        : "other"
            })
        } catch {
            setAttempt({ kind: "refused", reason: "other" })
        }
    }

    const cancel = (): void => {
        if (cancelling) return
        cancelledByUser.current = true
        setCancelling(true)
        void window.api.ideas.cancel().catch(() => undefined)
    }

    const openDetails = (): void => {
        setDetailsOpen(true)
        requestAnimationFrame(() => document.getElementById("ideas-run-details")?.scrollIntoView({ block: "nearest" }))
    }

    const showLater = (d: DecisionRec): void => {
        setLaterShown((m) => ({ ...m, [d.ideaId]: "loading" }))
        window.api.ideas
            .get(d.reportId)
            .catch(() => null)
            .then((r) => setLaterShown((m) => ({ ...m, [d.ideaId]: r })))
    }

    const onAccepted = (ideaId: string, p: { id: string; name: string }): void =>
        setAcceptedHere((m) => ({ ...m, [ideaId]: p }))
    const onCardAdded = (ideaId: string, p: { id: string; name: string }): void =>
        setCardsAdded((m) => ({ ...m, [ideaId]: p }))
    const readable = dec?.readable !== false

    // Loading: say nothing rather than flash "No ideas report yet".
    const ready = status !== null && list !== null && (selId === null || shown !== null)
    const unreadableReport = !!shown && shown.report === null
    const state = ready && !unreadableReport ? ideasViewState(status, report, attempt) : "none"
    const sentence = status ? attemptSentence(attempt, status.claude) : null
    const line = status ? statusLine(status, report, { isLatest, cancelling, now: Date.now() }) : ""
    const later = laterItems(dec?.records ?? [], shown?.id)
    // A row the user opened stays until the window closes, so deciding on it
    // (Accept, Dismiss) shows its confirmation instead of the row vanishing.
    const laterRows = [
        ...later,
        ...[...decMap.values()].filter((d) => d.ideaId in laterShown && d.reportId !== shown?.id && !later.includes(d))
    ]

    const statusRow = ready && (
        <div className="ideas-status">
            <span className={sentence ? "ideas-status-said" : undefined}>{sentence ?? line}</span>
            {status.running ? (
                <button
                    type="button"
                    aria-disabled={cancelling || undefined}
                    data-tip={cancelling ? "Already cancelling" : undefined}
                    onClick={cancel}
                >
                    Cancel run
                </button>
            ) : (
                state !== "A" && (
                    <button
                        type="button"
                        className="ideas-generate"
                        aria-disabled={noClaude(status.claude) || undefined}
                        data-tip={
                            status.claude === "missing"
                                ? NO_CLAUDE_TIP
                                : status.claude === "unsupported"
                                  ? NPM_CLAUDE_TIP
                                  : GENERATE_TIP
                        }
                        onClick={() => void generate()}
                    >
                        Generate now
                    </button>
                )
            )}
        </div>
    )

    return (
        <Modal onClose={() => close(false)} className="ideas-modal" labelledBy="ideas-modal-title" initialFocus="dialog">
            <div className="modal-head">
                <span id="ideas-modal-title">Ideas</span>
                <div className="ideas-head-controls">
                    {list && list.length > 0 && (
                        <select
                            className="ideas-picker"
                            aria-label="Report"
                            value={selId ?? ""}
                            onChange={(e) => {
                                pinned.current = e.target.value !== list[0]?.id
                                setSelId(e.target.value)
                            }}
                        >
                            {list.map((e, i) => (
                                <option key={e.id} value={e.id}>
                                    {pickerLabel(e, i === 0, Date.now())}
                                </option>
                            ))}
                        </select>
                    )}
                    <IconButton className="btn-min ideas-close" tip="Close" onClick={() => close(false)}>
                        <Icon name="close" size={14} />
                    </IconButton>
                </div>
            </div>
            <div className="modal-body ideas-body">
                {statusRow}

                {status?.running && (
                    <ol className="ideas-stages">
                        {stageRows(status.stage).map((r) => (
                            <li key={r.label} className={"ideas-stage " + r.state}>
                                {r.label}
                                {r.state === "current" && <span className="ideas-stage-now"> now</span>}
                            </li>
                        ))}
                    </ol>
                )}

                {dec && !dec.readable && (
                    <NoticeBar icon="help" head="Your earlier decisions couldn't be read, so ideas you've already decided may show as open.">
                        <p>New decisions can't be saved until the file is readable.</p>
                    </NoticeBar>
                )}

                {unreadableReport ? (
                    <NoticeBar icon="help" head="This report couldn't be read." />
                ) : (
                    ready &&
                    status && (
                        <IdeasStateBlock
                            state={state}
                            report={report}
                            attempt={attempt}
                            claude={status.claude}
                            onGenerate={() => void generate()}
                            onRunDetails={openDetails}
                            onSettings={() => {
                                close(false)
                                useSettings.getState().openSettings("ideas")
                            }}
                        />
                    )
                )}

                {report && (state === "G" || state === "H") && (
                    <section>
                        <div className="usage-section-title">Shortlist</div>
                        <div className="ideas-cards">
                            {report.finalists.map((f) => (
                                <IdeaCard
                                    key={f.id}
                                    report={report}
                                    f={f}
                                    decision={decMap.get(f.id)}
                                    acceptedInto={acceptedHere[f.id]}
                                    cardAdded={cardsAdded[f.id]}
                                    decisionsReadable={readable}
                                    onCardAdded={onCardAdded}
                                    onAccepted={onAccepted}
                                    onDecided={refreshDecisions}
                                />
                            ))}
                        </div>
                    </section>
                )}

                {ready && dec?.readable && laterRows.length > 0 && (
                    <section>
                        <div className="usage-section-title">Saved for later ({later.length})</div>
                        <div className="ideas-later">
                            {laterRows.map((d) => {
                                const entry = list?.find((e) => e.id === d.reportId)
                                const got = laterShown[d.ideaId]
                                const f = got && got !== "loading" ? got.finalists.find((x) => x.id === d.ideaId) : undefined
                                return (
                                    <div key={d.ideaId} className="ideas-later-item">
                                        <div className="ideas-later-row">
                                            <span className="ideas-later-title">{d.title}</span>
                                            <span className="idea-muted"> · from {fmtDay(entry?.finishedAt ?? d.at)}</span>
                                            {got === undefined && (
                                                <button type="button" className="btn-min" onClick={() => showLater(d)}>
                                                    Show
                                                </button>
                                            )}
                                        </div>
                                        {got !== undefined && got !== "loading" && !f && (
                                            <div className="idea-muted">
                                                Its report is no longer available, so it can't be accepted from here.
                                            </div>
                                        )}
                                        {got && got !== "loading" && f && (
                                            <IdeaCard
                                                report={got}
                                                f={f}
                                                // Collapses only once decided here; the old "later" is why it is listed.
                                                decision={d.decision === "later" ? undefined : d}
                                                acceptedInto={acceptedHere[f.id]}
                                                cardAdded={cardsAdded[f.id]}
                                                decisionsReadable={readable}
                                                onCardAdded={onCardAdded}
                                                allowLater={false}
                                                onAccepted={onAccepted}
                                                onDecided={refreshDecisions}
                                            />
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    </section>
                )}

                {report && report.dropped.length > 0 && (
                    <Disclosure
                        label={`Considered and dropped (${report.dropped.length})`}
                        open={droppedOpen}
                        onToggle={() => setDroppedOpen((v) => !v)}
                    >
                        <ul className="ideas-dropped">
                            {report.dropped.map((d, i) => {
                                const forbidden = typeof d.reason === "string" && d.reason.startsWith("forbidden: ")
                                return (
                                    <li key={d.id + i}>
                                        <span className="ideas-dropped-title">{d.title}</span>
                                        <span className="idea-muted">
                                            {" — "}
                                            {forbidden && <span className="ideas-label">FORBIDDEN </span>}
                                            {forbidden ? d.reason.slice("forbidden: ".length) : d.reason}
                                        </span>
                                    </li>
                                )
                            })}
                        </ul>
                    </Disclosure>
                )}

                {report && (
                    <Disclosure id="ideas-run-details" label="Run details" open={detailsOpen} onToggle={() => setDetailsOpen((v) => !v)}>
                        <div className="ideas-details">
                            {runDetailRows(report).map((r) => (
                                <div key={r.key} className="ideas-details-row">
                                    <span>{r.label}</span>
                                    <span className={r.loud ? "loud" : "idea-muted"}>{r.status}</span>
                                    <span className="num">{r.dur}</span>
                                    <span className="num">{r.tokens}</span>
                                    {r.note && <span className="ideas-details-note">{r.note}</span>}
                                </div>
                            ))}
                        </div>
                    </Disclosure>
                )}
            </div>
        </Modal>
    )
}
