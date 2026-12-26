import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { Icon } from "./Icon"
import {
    acceptPlan,
    acceptToCard,
    decisionLine,
    evidenceView,
    findDevdeckProject,
    LENS_WORD,
    rankShown,
    rulingShown,
    SIZE_WORD,
    type EvidenceUrl
} from "../ideas"
import type { Decision, DecisionRec, Finalist, IdeasReport } from "../../../shared/ideas"

/** main's REASON_MAX: a longer reason is refused by the decide payload check. */
const REASON_MAX = 500

/**
 * The `CardNotes` disclosure idiom from the Task board (chevron + label,
 * collapsed by default), controlled so a notice-bar action can open it.
 */
export function Disclosure({
    label,
    open,
    onToggle,
    children,
    id
}: {
    label: string
    open: boolean
    onToggle: () => void
    children: React.ReactNode
    id?: string
}): JSX.Element {
    return (
        <div className="board-card-notes ideas-disclosure" id={id}>
            <button type="button" className="board-btn board-notes-toggle" aria-expanded={open} onClick={onToggle}>
                <Icon name={open ? "chevronDown" : "chevronRight"} size={11} />
                {label}
            </button>
            {open && children}
        </div>
    )
}

const RULING_TIP = "The product-direction reviewer's call on whether this fits DevDeck"
const NO_RULING_TIP = "No ruling: the product-direction check didn't finish"
const OBS_TIP = "Numbered observations from this run's anonymised brief. This report didn't keep the brief, so only the numbers remain."
const OBS_KIND: Record<"usage" | "conversations", string> = { usage: "Usage signal", conversations: "From your conversations" }

function UrlRow({ u }: { u: EvidenceUrl }): JSX.Element {
    const [copy, setCopy] = useState<"idle" | "ok" | "fail">("idle")
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
    const doCopy = async (): Promise<void> => {
        // Only say Copied when main confirms the clipboard holds it.
        const ok = await window.api.clipboard.writeText(u.url).catch(() => false)
        setCopy(ok ? "ok" : "fail")
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopy("idle"), 1500)
    }
    return (
        <div className="idea-url">
            {/* Agent-chosen page: shown as text, never fetched or previewed. */}
            <span className="idea-url-text" data-tip={u.url}>
                <span className="idea-url-host">{u.host}</span>
                <span className="idea-url-path">{u.path}</span>
            </span>
            {/* shell.open allows only http/https in main. */}
            <button type="button" className="btn-min" onClick={() => void window.api.shell.open(u.url)}>
                Open
            </button>
            <button type="button" className="btn-min" onClick={() => void doCopy()}>
                {copy === "ok" ? "Copied" : copy === "fail" ? "Couldn't copy" : "Copy"}
            </button>
        </div>
    )
}

function Evidence({ evidence, brief }: { evidence: string[]; brief: IdeasReport["brief"] }): JSX.Element | null {
    const v = evidenceView(evidence, brief)
    const runs: React.ReactNode[] = []
    if (v.usage.length) runs.push(<span key="u" tabIndex={0} data-tip={OBS_TIP}>Usage signals {v.usage.join(", ")}</span>)
    if (v.conversations.length)
        runs.push(<span key="c" tabIndex={0} data-tip={OBS_TIP}>From your conversations {v.conversations.join(", ")}</span>)
    v.other.forEach((t, i) => runs.push(<span key={"o" + i}>{t}</span>))
    if (runs.length === 0 && v.urls.length === 0 && v.observed.length === 0) return null
    return (
        <div className="idea-evidence">
            {runs.length > 0 && (
                <div>
                    <span className="idea-k">Evidence </span>
                    {runs.map((r, i) => (
                        <span key={i}>
                            {i > 0 && " · "}
                            {r}
                        </span>
                    ))}
                </div>
            )}
            {runs.length === 0 && <span className="idea-k">Evidence</span>}
            {/* Post-redaction brief text, kept in the report: a text node, never markup. */}
            {v.observed.map((o) => (
                <div key={o.id} className="idea-line">
                    <span className="idea-k">
                        {OBS_KIND[o.kind]} {o.id}:{" "}
                    </span>
                    {o.text}
                </div>
            ))}
            {v.urls.map((u, i) => (
                <UrlRow key={i} u={u} />
            ))}
        </div>
    )
}

/**
 * One finalist (spec §7). Every agent string is a React text node; nothing is
 * parsed as markup. Accept adds the board card BEFORE recording the decision,
 * so a failed write can never leave "accepted" with no card.
 */
export function IdeaCard({
    report,
    f,
    decision,
    acceptedInto,
    cardAdded,
    decisionsReadable,
    allowLater = true,
    onCardAdded,
    onAccepted,
    onDecided
}: {
    report: IdeasReport
    f: Finalist
    decision: DecisionRec | undefined
    acceptedInto: { id: string; name: string } | undefined
    /** The board this idea's card already went to in this session, if any. Kept by the modal so it outlives this card. */
    cardAdded: { id: string; name: string } | undefined
    decisionsReadable: boolean
    allowLater?: boolean
    onCardAdded: (ideaId: string, project: { id: string; name: string }) => void
    onAccepted: (ideaId: string, project: { id: string; name: string }) => void
    onDecided: () => void
}): JSX.Element {
    // The stable slice; the devdeck lookup is derived below, never in a selector.
    const projects = useStore((s) => s.projects)
    const addBoardTask = useStore((s) => s.addBoardTask)
    const [mode, setMode] = useState<"actions" | "dismiss" | "pick">("actions")
    const [reopened, setReopened] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [reason, setReason] = useState("")
    const [pickId, setPickId] = useState("")
    const [moreOpen, setMoreOpen] = useState(false)

    const ranked = rankShown(report)
    const ruling = rulingShown(report, f)

    const decide = async (d: Decision, why?: string): Promise<boolean> => {
        try {
            return await window.api.ideas.decide({
                ideaId: f.id,
                reportId: report.id,
                // Main stores the report's own title whatever is sent; send it unedited.
                title: f.title,
                decision: d,
                ...(why ? { reason: why } : {})
            })
        } catch {
            return false
        }
    }

    const finish = (ok: boolean): void => {
        setBusy(false)
        if (ok) {
            setError(null)
            setMode("actions")
            setReopened(false)
            setReason("")
            onDecided()
        } else {
            setError("Couldn't save that decision. Nothing changed.")
        }
    }

    const acceptInto = async (target: { id: string; name: string }): Promise<void> => {
        const plan = acceptPlan(cardAdded, target)
        if (!plan) return
        const p = plan.project
        setBusy(true)
        if (plan.addCard) {
            const card = acceptToCard(f, report)
            addBoardTask(p.id, card.title, card.notes)
            onCardAdded(f.id, { id: p.id, name: p.name })
        }
        const ok = await decide("accepted")
        setBusy(false)
        if (ok) {
            setError(null)
            setMode("actions")
            setReopened(false)
            onAccepted(f.id, { id: p.id, name: p.name })
            onDecided()
        } else {
            setError(`Added the card to Tasks in ${p.name}, but couldn't record the decision, so this idea still shows as open.`)
        }
    }

    const onAccept = (): void => {
        if (busy || !decisionsReadable || (projects.length === 0 && !cardAdded)) return
        // A retry goes back to the board the card already went to, so no picker.
        const target = cardAdded ?? findDevdeckProject(projects)
        if (target) void acceptInto(target)
        else {
            setPickId(projects[0]?.id ?? "")
            setMode("pick")
        }
    }

    const later = async (): Promise<void> => {
        if (busy) return
        setBusy(true)
        finish(await decide("later"))
    }

    const dismiss = async (): Promise<void> => {
        if (busy) return
        setBusy(true)
        finish(await decide("dismissed", reason.trim() || undefined))
    }

    const openTasks = (): void => {
        if (!acceptedInto) return
        const s = useStore.getState()
        void s.setActiveProject(acceptedInto.id)
        s.setView("tasks")
        s.setIdeasOpen(false)
    }

    const head = (
        <div className="idea-card-head">
            {ranked && <span className="idea-rank">{f.rank}</span>}
            <span className="idea-title">{f.title}</span>
            {ruling === "none" ? (
                <span className="probe-tag idea-ruling none" data-tip={NO_RULING_TIP}>
                    NO RULING
                </span>
            ) : (
                <span className={"probe-tag idea-ruling " + ruling} data-tip={RULING_TIP}>
                    {ruling === "fits" ? "FITS" : "STRETCHES"}
                </span>
            )}
        </div>
    )

    // Decided and not reopened: the body collapses to one line, title kept.
    if (decision && !reopened) {
        const line = decisionLine(decision, report.id, decision.decision === "accepted" ? acceptedInto?.name : undefined)
        return (
            <article className="idea-card decided">
                {head}
                <div className={"idea-decided" + (ranked ? " indent" : "")}>
                    {decision.decision === "accepted" && <Icon name="check" size={13} />}
                    <span>
                        {line.text}
                        {line.reason && <span className="idea-muted"> — {line.reason}</span>}
                    </span>
                    {line.openTasks && (
                        <button type="button" className="btn-min" onClick={openTasks}>
                            Open Tasks
                        </button>
                    )}
                    {line.change && (
                        <button type="button" className="btn-min" onClick={() => setReopened(true)}>
                            Change
                        </button>
                    )}
                </div>
            </article>
        )
    }

    const noProjects = projects.length === 0 && !cardAdded
    const acceptOff = busy || noProjects || !decisionsReadable
    const acceptTip = busy
        ? "Saving…"
        : !decisionsReadable
          ? "Decisions can't be saved until the decisions file is readable"
          : noProjects
            ? "Add a project first — Accept puts a card on a project's Task board"
            : undefined
    const keepDecision = reopened && (
        <button type="button" className="btn-min" onClick={() => setReopened(false)}>
            Keep decision
        </button>
    )

    return (
        <article className="idea-card">
            {head}
            <div className={"idea-card-body" + (ranked ? " indent" : "")}>
                <div className="idea-class">
                    {!ranked && <span>UNRANKED · </span>}
                    {SIZE_WORD[f.size] ?? f.size} · {LENS_WORD[f.lens] ?? f.lens}
                </div>
                <div className="idea-text">{f.problem}</div>
                {f.why && f.why !== "not reviewed" && (
                    <div className="idea-line">
                        <span className="idea-k">Why: </span>
                        {f.why}
                    </div>
                )}
                {ruling !== "none" && f.rulingNote && (
                    <div className="idea-line">
                        <span className="idea-k">DevDeck: </span>
                        {f.rulingNote}
                    </div>
                )}
                <Evidence evidence={f.evidence} brief={report.brief} />
                <Disclosure label="Proposal and risk" open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}>
                    <div className="board-notes-body idea-more">
                        <p>
                            <span className="idea-k">Proposal: </span>
                            {f.proposal}
                        </p>
                        <p>
                            <span className="idea-k">Risk: </span>
                            {f.risk}
                        </p>
                    </div>
                </Disclosure>

                {mode === "pick" ? (
                    <div className="idea-actions">
                        <span>No project is named devdeck. Add the card to:</span>
                        <select aria-label="Project" value={pickId} onChange={(e) => setPickId(e.target.value)}>
                            {projects.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>
                        <button
                            type="button"
                            className="board-btn"
                            aria-disabled={busy || undefined}
                            data-tip={busy ? "Saving…" : undefined}
                            onClick={() => {
                                const p = projects.find((x) => x.id === pickId)
                                if (p && !busy) void acceptInto(p)
                            }}
                        >
                            Add card
                        </button>
                        <button type="button" className="btn-min" onClick={() => setMode("actions")}>
                            Cancel
                        </button>
                        {keepDecision}
                    </div>
                ) : (
                    <div className="idea-actions">
                        <button
                            type="button"
                            className="board-btn"
                            aria-disabled={acceptOff || undefined}
                            data-tip={acceptTip}
                            onClick={onAccept}
                        >
                            Accept
                        </button>
                        {allowLater && (
                            <button
                                type="button"
                                className="board-btn"
                                aria-disabled={busy || undefined}
                                data-tip={busy ? "Saving…" : undefined}
                                onClick={() => void later()}
                            >
                                Later
                            </button>
                        )}
                        <button
                            type="button"
                            className="board-btn"
                            aria-disabled={busy || undefined}
                            data-tip={busy ? "Saving…" : undefined}
                            onClick={() => !busy && setMode(mode === "dismiss" ? "actions" : "dismiss")}
                        >
                            Dismiss
                        </button>
                        {keepDecision}
                    </div>
                )}

                {mode === "dismiss" && (
                    <div className="idea-dismiss">
                        <input
                            autoFocus
                            maxLength={REASON_MAX}
                            value={reason}
                            placeholder="Why not? (optional, short — shared with future runs)"
                            aria-label="Why not? (optional)"
                            onChange={(e) => setReason(e.target.value)}
                            // Capture phase: the Modal listens for Escape on its own
                            // element, which a bubbling handler here would reach too late.
                            onKeyDownCapture={(e) => {
                                if (e.key === "Escape") {
                                    e.stopPropagation()
                                    e.preventDefault()
                                    setMode("actions")
                                } else if (e.key === "Enter") {
                                    e.preventDefault()
                                    void dismiss()
                                }
                            }}
                        />
                        <div className="idea-hint">
                            Future runs read this, including the one that searches the web. Don't paste conversation, client or code text.
                        </div>
                        <div className="idea-actions">
                            <button
                                type="button"
                                className="board-btn"
                                aria-disabled={busy || undefined}
                                data-tip={busy ? "Saving…" : undefined}
                                onClick={() => void dismiss()}
                            >
                                Dismiss idea
                            </button>
                            <button type="button" className="btn-min" onClick={() => setMode("actions")}>
                                Cancel
                            </button>
                        </div>
                    </div>
                )}

                {error && <div className="idea-error">{error}</div>}
            </div>
        </article>
    )
}
