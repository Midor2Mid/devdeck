import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { Modal } from "./Modal"
import type { PickedElement } from "../../../shared/browserPick"
import { judgePick } from "../browserPickFlow"
import type { WebviewEl } from "./useBrowserWebview"

// Comment mode: pick an element in the page, write a note, send the notes (with
// console problems, failed requests and a screenshot) to the agent.

export interface PageComment extends PickedElement {
    id: string
    note: string
}

export function useBrowserComments(
    projectId: string,
    wvRef: React.RefObject<WebviewEl>,
    consoleRef: React.RefObject<{ level: number; message: string }[]>
) {
    const sendToAgent = useStore((s) => s.sendToAgent)
    const projectPath = useStore((s) => s.activeProject()?.path ?? "")
    const [commentMode, setCommentMode] = useState(false)
    const [comments, setComments] = useState<PageComment[]>([])
    const [pending, setPending] = useState<PickedElement | null>(null)
    const [note, setNote] = useState("")
    const [sent, setSent] = useState(false)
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
        // The project's page loads next; its dom-ready restarts the picker.
        showPending(null)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId])

    const addComment = (): void => {
        if (!pending) return
        setComments((c) => [...c, { ...pending, id: crypto.randomUUID(), note: note.trim() }])
        showPending(null)
        setNote("")
        resumePick()
    }

    const sendToAI = async (lastAgent: string | null | undefined): Promise<void> => {
        if (!comments.length || !lastAgent || sent) return
        const byUrl: Record<string, PageComment[]> = {}
        for (const c of comments) (byUrl[c.url] = byUrl[c.url] ?? []).push(c)
        let text = "Feedback from the browser:\n"
        for (const [url, list] of Object.entries(byUrl)) {
            text += `\nPage: ${url}\n`
            list.forEach((c, i) => {
                text += `  ${i + 1}. [${c.selector}] "${c.text}"${c.note ? " - " + c.note : ""}\n`
            })
        }

        // Recent console errors/warnings (level >= 2).
        const problems = (consoleRef.current ?? []).filter((l) => l.level >= 2).slice(-15)
        if (problems.length) {
            text += "\nConsole errors/warnings:\n"
            problems.forEach((l) => (text += `  - ${l.message}\n`))
        }

        // Network: summary + any failed / non-2xx requests.
        try {
            const id = wvRef.current?.getWebContentsId() ?? -1
            if (id >= 0) {
                const net = await window.api.browser.netGet(id)
                const bad = net.filter((r) => r.failed || r.status >= 400)
                if (net.length) {
                    text += `\nNetwork: ${net.length} requests, ${bad.length} failed/4xx/5xx\n`
                    bad.slice(-15).forEach((r) => {
                        text += `  - ${r.method} ${r.failed ? "FAILED" : r.status} ${r.url}\n`
                    })
                }
            }
        } catch {
            /* network capture is best-effort */
        }

        // Capture a screenshot, save it into the project, reference its path.
        try {
            const img = await wvRef.current?.capturePage()
            if (img) {
                const path = await window.api.browser.saveShot(projectPath, img.toDataURL())
                if (path) text += `\nScreenshot: ${path}\n`
            }
        } catch {
            /* screenshot is best-effort */
        }

        // sendToAgent returns false when there is no agent session to send to.
        // Ignoring it cleared the user's typed comments into the void and showed
        // "sent".
        if (!sendToAgent(text + "\n")) return
        setSent(true)
        setTimeout(() => setSent(false), 1500)
        setComments([])
    }

    return {
        commentMode,
        commentOn: (): boolean => modeRef.current,
        setMode,
        comments,
        removeComment: (id: string): void => setComments((cs) => cs.filter((x) => x.id !== id)),
        pending,
        onNavStart: (): void => {
            navigating.current = true
        },
        /** A new document: its isolated world has no picker, so start one if mode is on. */
        onDomReady: (): void => {
            navigating.current = false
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

export function CommentList(props: { comments: PageComment[]; onRemove: (id: string) => void }): JSX.Element | null {
    if (props.comments.length === 0) return null
    return (
        <div className="comment-list">
            {props.comments.map((c) => (
                <div key={c.id} className="comment-row">
                    <code className="comment-sel">{c.selector}</code>
                    <span className="comment-note">{c.note || c.text}</span>
                    <span className="tab-close" onClick={() => props.onRemove(c.id)}>
                        ×
                    </span>
                </div>
            ))}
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
            {pending.text && <p className="muted small">"{pending.text}"</p>}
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
