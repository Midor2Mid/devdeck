import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { Modal } from "./Modal"
import { acceptPick, arm, armStatement, disarm, type PickGate, type PickedElement } from "../browserPick"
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

    // Pick mode's gate: the nonce minted for this activation (browserPick). A
    // page cannot learn it, so it cannot forge a pick; it rotates after every
    // accepted pick so a nonce a page captured from a real one is already dead.
    const gateRef = useRef<PickGate>(disarm())
    const pushGate = (g: PickGate): void => {
        gateRef.current = g
        wvRef.current?.executeJavaScript(armStatement(g.nonce)).catch(() => undefined)
    }

    const setMode = (on: boolean): void => {
        setCommentMode(on)
        pushGate(on ? arm(crypto.randomUUID()) : disarm())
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
        setPending(null)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId])

    const addComment = (): void => {
        if (!pending) return
        setComments((c) => [...c, { ...pending, id: crypto.randomUUID(), note: note.trim() }])
        setPending(null)
        setNote("")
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
        armCode: (): string => armStatement(gateRef.current.nonce),
        pick: (message: string): void => {
            const r = acceptPick(gateRef.current, message)
            if (!r.picked) return
            setPending(r.picked)
            setNote("")
            // The pick spent this activation; mode is still on, so start the next.
            pushGate(modeRef.current ? arm(crypto.randomUUID()) : r.gate)
        },
        cancelPending: (): void => setPending(null),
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
