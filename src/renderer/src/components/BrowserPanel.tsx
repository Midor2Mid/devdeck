import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { pageCovered } from "../appWindows"
import { Icon } from "./Icon"
import { WaitOverlay, ErrorOverlay } from "./BrowserOverlays"
import { BrowserAddress, selectIfFocused } from "./BrowserAddress"
import { CommentList, CommentModal, useBrowserComments } from "./BrowserComments"
import { useBrowserWebview } from "./useBrowserWebview"
import { BROWSER_PARTITION } from "../../../shared/browserSession"
import { connectingNote, displayUrl, isBlankPage } from "../browserView"
import { sendCopy, unsent } from "../browserFeedback"
import { hasLeaf } from "../layout"

// The Browser panel: a dev-preview browser for the app being built (UI spec
// 2026-12-16-browser-preview-ui.md). This file is the layout and the toolbar;
// the webview lifecycle, the address field and comment mode live beside it.

const NO_RECENTS: string[] = []

/**
 * Where the panel's own chords stand aside (spec §10 gating): the inline
 * dev-server command field and the comment modal are text the user is typing,
 * and any window over the page hides what they would do.
 */
function typingElsewhere(): boolean {
    return pageCovered() || !!(document.activeElement as HTMLElement | null)?.closest(".browser-wait-field, .modal")
}

export function BrowserPanel(): JSX.Element {
    const lastAgent = useStore((s) => s.lastAgentTermId)
    // Stable slices; the target's name is derived below, outside any selector.
    const paneLabel = useStore((s) => s.paneLabel)
    const tabsByProject = useStore((s) => s.tabsByProject)
    const projects = useStore((s) => s.projects)
    const termNames = useStore((s) => s.termNames)
    const projectId = useStore((s) => s.activeId ?? "")
    // The stored array itself (stable between renders), never a `?? []` made here.
    const recents = useStore((s) => s.browserState[projectId]?.recents) ?? NO_RECENTS
    const inputRef = useRef<HTMLInputElement>(null)

    const focusAddress = (): void => {
        const el = inputRef.current
        if (!el || typingElsewhere()) return
        el.focus()
        // After the field swaps the short form for the full URL.
        selectIfFocused(el)
    }

    // The two hooks need each other (an overlay switches comment mode off; a
    // new document restarts the picker), so they meet through this ref.
    const commentsRef = useRef<ReturnType<typeof useBrowserComments> | null>(null)
    const web = useBrowserWebview(projectId, {
        onNavStart: () => commentsRef.current?.onNavStart(),
        onDomReady: () => commentsRef.current?.onDomReady(),
        onLoadStop: () => commentsRef.current?.onLoadStop(),
        onOverlay: () => {
            if (commentsRef.current?.commentOn()) commentsRef.current.setMode(false)
        },
        onPageKey: (action) => {
            if (action === "focus-address") focusAddress()
            else if (!typingElsewhere()) web.hardReload()
        }
    })
    const c = useBrowserComments(projectId, web.wvRef, web.consoleRef)
    commentsRef.current = c
    const { overlay, pageUrl, title, loading, canBack, canFwd, devtools, pending } = web

    // A one-second clock only while a load is pending, for the connecting note.
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        if (!pending) return
        setNow(Date.now())
        const t = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(t)
    }, [pending])
    const connecting = overlay ? null : connectingNote(
        pending?.url,
        pending ? now - pending.at : 0,
        !!pageUrl && pageUrl !== "about:blank"
    )

    // Ctrl+L and Ctrl+Shift+R while focus is in the panel's own chrome. Inside
    // the page they arrive from main instead (onPageKey). App.tsx steps aside
    // for Ctrl+Shift+R in this view, as it does for Ctrl+Shift+F in Terminal.
    const webRef = useRef(web)
    webRef.current = web
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (useStore.getState().view !== "browser") return
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return
            if (!e.shiftKey && e.code === "KeyL") {
                if (typingElsewhere()) return
                e.preventDefault()
                focusAddress()
            } else if (e.shiftKey && e.code === "KeyR") {
                if (typingElsewhere()) return
                e.preventDefault()
                webRef.current.hardReload()
            }
        }
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // ---- derived labels ----
    const n = unsent(c.comments).length
    const canSend = n > 0 && !!lastAgent
    // The send goes to the last agent you focused, which may sit in another
    // project's tab: name it, and its project when that is not this one.
    void termNames
    const targetPid = lastAgent
        ? Object.keys(tabsByProject).find((pid) => tabsByProject[pid].some((t) => hasLeaf(t.root, lastAgent)))
        : undefined
    const target = lastAgent
        ? paneLabel(lastAgent) +
          (targetPid && targetPid !== projectId ? ` in ${projects.find((p) => p.id === targetPid)?.name ?? "another project"}` : "")
        : null
    const copy = sendCopy(n, target)
    // The frame's one fill: → Agent only while the page is shown (spec §7).
    const agentFill = canSend && !overlay && !c.sent
    const agentTip = c.sent ? undefined : copy.tip
    // Not when it only repeats the address (Chromium's stand-in for a missing <title>).
    const showTitle =
        !!title &&
        !overlay &&
        ![pageUrl, displayUrl(pageUrl), pageUrl.replace(/^https?:\/\//i, "")].includes(title)
    const commentTip = overlay
        ? "Comment mode — unavailable until the page loads"
        : c.commentMode
          ? "Turn off comment mode"
          : "Comment mode — click an element on the page to annotate it"

    return (
        <div className="browser-panel">
            <div className="browser-bar">
                <div className="browser-group">
                    <button
                        className="icon-action"
                        aria-label="Back"
                        aria-disabled={!canBack || undefined}
                        data-tip={canBack ? "Back" : "Back — no earlier page"}
                        onClick={web.goBack}
                    >
                        <Icon name="arrowLeft" size={14} />
                    </button>
                    <button
                        className="icon-action"
                        aria-label="Forward"
                        aria-disabled={!canFwd || undefined}
                        data-tip={canFwd ? "Forward" : "Forward — no later page"}
                        onClick={web.goForward}
                    >
                        <Icon name="arrowRight" size={14} />
                    </button>
                    <button
                        className="icon-action"
                        aria-label={loading ? "Stop loading" : "Reload"}
                        data-tip={loading ? "Stop loading" : "Reload — Shift+click to reload without the cache"}
                        onClick={(e) => web.reload(e.shiftKey)}
                    >
                        <Icon name={loading ? "close" : "reload"} size={14} />
                    </button>
                </div>

                <BrowserAddress
                    projectId={projectId}
                    inputRef={inputRef}
                    pageUrl={pageUrl}
                    pendingUrl={pending?.url ?? null}
                    overlayUp={!!overlay}
                    recents={recents}
                    pageBlocked={web.pageBlocked}
                    onClearPageBlocked={web.clearPageBlocked}
                    onNavigate={web.navigate}
                />

                {showTitle && (
                    <span
                        className="browser-title"
                        onMouseEnter={(e) => {
                            // A tip only when the title is cut off; otherwise it repeats itself.
                            const el = e.currentTarget
                            if (el.scrollWidth > el.clientWidth) el.setAttribute("data-tip", title)
                            else el.removeAttribute("data-tip")
                        }}
                    >
                        {title}
                    </span>
                )}

                <div className="browser-group">
                    <button
                        className={"icon-action" + (devtools ? " on" : "")}
                        aria-label="DevTools"
                        aria-pressed={devtools}
                        data-tip={devtools ? "Close DevTools" : "Open DevTools"}
                        onClick={web.toggleDevtools}
                    >
                        <Icon name="code" size={14} />
                    </button>
                    <button
                        className={"icon-action" + (c.commentMode ? " on" : "")}
                        aria-label="Comment mode"
                        aria-pressed={c.commentMode}
                        aria-disabled={overlay ? true : undefined}
                        data-tip={commentTip}
                        onClick={() => !overlay && c.setMode(!c.commentMode)}
                    >
                        <Icon name="pencil" size={14} />
                    </button>
                </div>

                {/* "Sent" is a confirmation, not an unavailable control: full ink, inert for its 1.5 s. */}
                <button
                    className={agentFill ? "accent" : undefined}
                    // The reason rides in the name too: a tooltip alone reaches neither the
                    // keyboard nor a screen reader, and the dim button otherwise reads broken.
                    aria-label={c.sent ? `Sent to ${c.sent}` : copy.label}
                    aria-disabled={(!canSend && !c.sent) || undefined}
                    data-tip={agentTip}
                    onClick={() => target && void c.sendToAI(lastAgent, target)}
                >
                    {c.sent ? (
                        <span className="browser-sent">
                            Sent to {c.sent} <Icon name="check" size={12} />
                        </span>
                    ) : n > 0 ? (
                        `→ Agent (${n})`
                    ) : (
                        "→ Agent"
                    )}
                </button>

                {loading && <div className="browser-loading" aria-hidden="true" />}
            </div>

            <div className="browser-stage">
                <webview
                    ref={web.wvRef as unknown as React.Ref<HTMLWebViewElement>}
                    src={web.initialSrc}
                    partition={BROWSER_PARTITION}
                    style={{ width: "100%", height: "100%" }}
                />
                {/* The blank start page says what to do instead of showing white.
                    pageUrl is "" until the first commit, so the start target stands in. */}
                {!overlay && !loading && !pending && isBlankPage(pageUrl || web.initialSrc) && (
                    <div className="browser-overlay">
                        <div className="browser-wait">
                            <p className="browser-wait-title">No page open</p>
                            <p className="browser-wait-body">
                                Enter a URL or press <kbd>Ctrl+L</kbd>. The last page you open here, such
                                as your dev server, reopens with the project.
                            </p>
                        </div>
                    </div>
                )}
                {connecting && (
                    <div className="browser-connecting" role="status">
                        <span>{connecting.text}</span>
                        {connecting.slow && (
                            <button type="button" className="btn-min" onClick={web.stop}>
                                Stop
                            </button>
                        )}
                    </div>
                )}
                {c.commentMode && !connecting && (
                    <div className="comment-hint">
                        <Icon name="pencil" size={12} />
                        Comment mode on — click any element on the page to annotate it.
                    </div>
                )}
                {overlay?.kind === "wait" && (
                    <WaitOverlay
                        projectId={projectId}
                        url={overlay.url}
                        phase={overlay.phase}
                        checking={overlay.checking}
                        onRetry={web.retry}
                        onStopWaiting={web.stopWaiting}
                    />
                )}
                {overlay?.kind === "error" && (
                    <ErrorOverlay
                        url={overlay.url}
                        label={overlay.label}
                        checking={overlay.checking}
                        onRetry={web.retry}
                    />
                )}
            </div>

            <CommentList
                comments={c.comments}
                pageUrl={pageUrl}
                onRemove={c.removeComment}
                onClearSent={c.clearSent}
            />

            {c.pending && (
                <CommentModal
                    pending={c.pending}
                    note={c.note}
                    setNote={c.setNote}
                    onCancel={c.cancelPending}
                    onAdd={c.addComment}
                />
            )}
        </div>
    )
}
