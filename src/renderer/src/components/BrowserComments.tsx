import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { Modal } from "./Modal"
import type { PickedElement } from "../../../shared/browserPick"
import { judgePick } from "../browserPickFlow"
import {
    checkBoundSend,
    commentPageLabel,
    dropSent,
    markSentIds,
    projectOfTerm,
    quotedText,
    SEND_REFUSED,
    savedCopy,
    unsent
} from "../browserFeedback"
import { hasLeaf } from "../layout"
import { toast } from "../toast"
import type { WebviewEl } from "./useBrowserWebview"

// Comment mode: pick an element in the page, write a note, send the notes (with
// console problems, failed requests and a screenshot) to the agent.

export interface PageComment extends PickedElement {
    id: string
    note: string
    /** The session it was sent to; the row stays, dimmed, until the next page load or Clear. */
    sentTo?: string
}

export function useBrowserComments(
    projectId: string,
    wvRef: React.RefObject<WebviewEl>,
    consoleRef: React.RefObject<{ level: number; message: string }[]>
) {
    const sendToTerm = useStore((s) => s.sendToTerm)
    const projectPath = useStore((s) => s.activeProject()?.path ?? "")
    const [commentMode, setCommentMode] = useState(false)
    const [comments, setComments] = useState<PageComment[]>([])
    const [pending, setPending] = useState<PickedElement | null>(null)
    const [note, setNote] = useState("")
    // The session the last send went to, for the 1.5 s confirmation; null otherwise.
    const [sent, setSent] = useState<string | null>(null)
    const modeRef = useRef(commentMode)
    modeRef.current = commentMode
    // Set by hand as well as from state: an answer can arrive before the
    // render that would copy `pending` here.
    const pendingRef = useRef(pending)
    pendingRef.current = pending
    const showPending = (p: PickedElement | null): void => {
        pendingRef.current = p
        setPending(p)
    }

    // Picking is one-shot: each window.api.browser.pick call runs the picker
    // (in an isolated world, in main) until ONE trusted click, Escape or a
    // cancel. `seq` names the latest call; an answer to an older one is dropped
    // (judgePick). `idle` is true when no call is in flight. `navigating` lets
    // a null caused by navigation wait for the next dom-ready instead of
    // switching mode off.
    const seq = useRef(0)
    const idle = useRef(true)
    const navigating = useRef(false)
    /** A send between the click and main's answer (sendToAI). */
    const sending = useRef(false)

    const wcId = (): number => {
        try {
            return wvRef.current?.getWebContentsId() ?? -1
        } catch {
            return -1
        }
    }

    const startPick = (): void => {
        const mine = ++seq.current
        const id = wcId()
        // Not attached yet: dom-ready starts it.
        if (id < 0) {
            idle.current = true
            return
        }
        idle.current = false
        window.api.browser.pick(id).then(
            (raw) => onAnswer(mine, raw),
            () => onAnswer(mine, null)
        )
    }

    const stopPick = (): void => {
        seq.current++
        idle.current = true
        const id = wcId()
        if (id >= 0) void window.api.browser.pickCancel(id).catch(() => undefined)
    }

    const onAnswer = (mine: number, raw: unknown): void => {
        if (mine === seq.current) idle.current = true
        const d = judgePick(
            {
                mine,
                current: seq.current,
                mode: modeRef.current,
                navigating: navigating.current,
                editing: pendingRef.current !== null
            },
            raw
        )
        if (d.kind === "accept") {
            // One pick per comment: nothing listens while the modal is open,
            // so a stray click behind it cannot wipe the note. Adding or
            // cancelling the comment starts the next pick (resumePick).
            showPending(d.picked)
            setNote("")
        } else if (d.kind === "off") {
            setMode(false)
        }
    }

    const setMode = (on: boolean): void => {
        setCommentMode(on)
        modeRef.current = on
        if (on && pendingRef.current === null) startPick()
        else if (!on) stopPick()
    }

    /** The open comment was added or cancelled: pick again if mode is still on. */
    const resumePick = (): void => {
        if (modeRef.current && pendingRef.current === null) startPick()
    }

    // The page's unsent comments belong to the project they were made in. One
    // shared browser kept project A's notes after a switch to B, so "→ Agent"
    // could send A's comments into B's session. Kept in memory per project.
    const byProject = useRef<Record<string, PageComment[]>>({})
    const shownFor = useRef(projectId)
    useEffect(() => {
        const prev = shownFor.current
        if (prev === projectId) return
        byProject.current[prev] = comments
        shownFor.current = projectId
        setComments(byProject.current[projectId] ?? [])
        // An open comment belonged to the previous project's page. Comment
        // mode ends too: waiting for dom-ready to restart the picker left mode
        // showing on with nothing listening when the new project's page did
        // not navigate (review N3). setMode(false) also cancels a pending pick.
        showPending(null)
        setNote("")
        if (modeRef.current) setMode(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId])

    const addComment = (): void => {
        if (!pending) return
        setComments((c) => [...c, { ...pending, id: crypto.randomUUID(), note: note.trim() }])
        showPending(null)
        setNote("")
        resumePick()
    }

    /**
     * Send to the session the button named (`termId`, labelled `target`), and
     * only to it. Bound at the click: the captures below take real time, and
     * resolving "the last agent" again afterwards could type the comments into
     * a different session than the one named. Nothing is sent - and the rows
     * stay unsent - if it closed, moved or the project changed meanwhile.
     */
    const sendToAI = async (termId: string | null | undefined, target: string): Promise<void> => {
        const toSend = unsent(comments)
        // One send in flight: `sent` is set only after the captures and main's
        // answer, so a double click used to start a second send of the same rows.
        if (!toSend.length || !termId || sent || sending.current) return
        sending.current = true
        try {
            await sendNow(termId, target, toSend)
        } finally {
            sending.current = false
        }
    }

    const sendNow = async (termId: string, target: string, toSend: PageComment[]): Promise<void> => {
        const where = (): { termProject: string | undefined; activeProject: string } => {
            const s = useStore.getState()
            return { termProject: projectOfTerm(s.tabsByProject, termId, hasLeaf), activeProject: s.activeId ?? "" }
        }
        const atClick = where()
        if (atClick.termProject === undefined) {
            toast(`Not sent to ${target} - ${SEND_REFUSED.gone}.`)
            return
        }
        const bound = { termProject: atClick.termProject, activeProject: atClick.activeProject }
        const ids = new Set(toSend.map((c) => c.id))
        let net: Awaited<ReturnType<typeof window.api.browser.netGet>> | null = null
        try {
            const id = wvRef.current?.getWebContentsId() ?? -1
            if (id >= 0) net = await window.api.browser.netGet(id)
        } catch {
            /* network capture is best-effort */
        }

        // Capture a screenshot, save it into the project, reference its path.
        let screenshot: string | null = null
        try {
            const img = await wvRef.current?.capturePage()
            if (img) screenshot = (await window.api.browser.saveShot(projectPath, img.toDataURL())) || null
        } catch {
            /* screenshot is best-effort */
        }

        // Almost all of this is page-authored. Main composes the file from it
        // (composeFeedback, with redaction) - none of it is typed into a pty.
        // Plain fields only: the tray's own bookkeeping does not cross.
        const input = {
            comments: toSend.map(({ selector, tag, text, url, note }) => ({ selector, tag, text, url, note })),
            console: consoleRef.current ?? [],
            net,
            screenshot
        }

        const refused = checkBoundSend(bound, where())
        if (refused) {
            toast(`Not sent to ${target} - ${SEND_REFUSED[refused]}. Your comments are still here.`)
            return
        }
        // Main types it only into a live agent, as one line (main/agentSend.ts):
        // page text typed into the bare shell an agent left would run.
        // A refusal keeps the comments; ignoring it once cleared them into
        // the void and showed "sent".
        const r = await sendToTerm(termId, input)
        if (!r.ok) {
            toast(`Not sent to ${target} - ${r.error}. Your comments are still here.`)
            return
        }
        // Say that a file was written, and where: the terminal only gets a line
        // naming it, and the user may be in another view when that lands.
        toast(savedCopy(r.file, target))
        setSent(target)
        setTimeout(() => setSent(null), 1500)
        // Kept, marked with where they went: the only other record of the send
        // is text typed into a terminal in another view. Only the rows that
        // went out - one added during the captures was not in this message.
        setComments((cs) => markSentIds(cs, ids, target))
    }

    return {
        commentMode,
        commentOn: (): boolean => modeRef.current,
        setMode,
        comments,
        removeComment: (id: string): void => setComments((cs) => cs.filter((x) => x.id !== id)),
        clearSent: (): void => setComments((cs) => dropSent(cs)),
        pending,
        onNavStart: (): void => {
            navigating.current = true
        },
        /** A new document: its isolated world has no picker, so start one if mode is on. */
        onDomReady: (): void => {
            navigating.current = false
            // A new document: what was sent was about the last one.
            setComments((cs) => dropSent(cs))
            if (modeRef.current && pendingRef.current === null) startPick()
        },
        /** A navigation that never committed still ends here: pick again if nothing is listening. */
        onLoadStop: (): void => {
            navigating.current = false
            if (modeRef.current && pendingRef.current === null && idle.current) startPick()
        },
        cancelPending: (): void => {
            showPending(null)
            resumePick()
        },
        note,
        setNote,
        addComment,
        sent,
        sendToAI
    }
}

export function CommentList(props: {
    comments: PageComment[]
    /** The page on screen; a row from any other page names its own. */
    pageUrl: string
    onRemove: (id: string) => void
    onClearSent: () => void
}): JSX.Element | null {
    if (props.comments.length === 0) return null
    const anySent = props.comments.some((c) => c.sentTo)
    return (
        <div className="comment-list">
            {anySent && (
                <div className="comment-list-head">
                    <span>Sent comments stay here until the page reloads. A copy is in .devdeck/feedback/.</span>
                    <button type="button" className="btn-min" onClick={props.onClearSent}>
                        Clear sent
                    </button>
                </div>
            )}
            {props.comments.map((c) => {
                const page = commentPageLabel(c.url, props.pageUrl)
                return (
                <div key={c.id} className={"comment-row" + (c.sentTo ? " sent" : "")}>
                    {page && (
                        <span className="comment-page" data-tip={`On ${c.url}`}>
                            {page}
                        </span>
                    )}
                    <code className="comment-sel">{c.selector}</code>
                    <span className="comment-note">{c.note || quotedText(c.text)}</span>
                    {c.sentTo && <span className="comment-sent">Sent to {c.sentTo}</span>}
                    <button
                        type="button"
                        className="tab-close"
                        aria-label={`Remove comment on ${c.selector}`}
                        data-tip="Remove comment"
                        onClick={() => props.onRemove(c.id)}
                    >
                        ×
                    </button>
                </div>
                )
            })}
        </div>
    )
}

export function CommentModal(props: {
    pending: PickedElement
    note: string
    setNote: (v: string) => void
    onCancel: () => void
    onAdd: () => void
}): JSX.Element {
    const { pending, note, setNote, onCancel, onAdd } = props
    return (
        <Modal onClose={onCancel} labelledBy="comment-modal-title">
            <div className="modal-title" id="comment-modal-title">Comment on element</div>
            <code className="token">{pending.selector}</code>
            {pending.text && <p className="muted small">"{quotedText(pending.text)}"</p>}
            <textarea
                className="code-area"
                autoFocus
                placeholder="What should change here?"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onAdd()
                }}
            />
            <div className="modal-actions">
                <span className="spacer" />
                <button onClick={onCancel}>Cancel</button>
                <button className="accent" onClick={onAdd}>
                    Add comment
                </button>
            </div>
        </Modal>
    )
}
