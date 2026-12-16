import { useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "../store"
import { Modal } from "./Modal"
import { Icon } from "./Icon"
import { WaitOverlay, ErrorOverlay } from "./BrowserOverlays"
import { resolveInput, BLOCKED_REASON } from "../../../shared/browserInput"
import { BROWSER_PARTITION } from "../../../shared/browserSession"
import { pointerStep, type PointerAt } from "../hoverSelect"
import {
    START_URL,
    classifyLoadFailure,
    displayUrl,
    errorLabel,
    securityIndicator,
    suggestionRows,
    type WaitPhase
} from "../browserView"

interface PageComment {
    id: string
    selector: string
    tag: string
    text: string
    url: string
    note: string
}

/** The slice of Electron's <webview> this panel calls. Most throw before dom-ready. */
interface WebviewEl extends HTMLElement {
    loadURL(url: string): Promise<void>
    getURL(): string
    getTitle(): string
    getWebContentsId(): number
    reload(): void
    reloadIgnoringCache(): void
    stop(): void
    goBack(): void
    goForward(): void
    canGoBack(): boolean
    canGoForward(): boolean
    openDevTools(): void
    closeDevTools(): void
    isDevToolsOpened(): boolean
    executeJavaScript(code: string): Promise<unknown>
    capturePage(): Promise<{ toDataURL(): string }>
}

type Overlay =
    | { kind: "wait"; url: string; phase: WaitPhase; checking: boolean }
    | { kind: "error"; url: string; label: string; checking: boolean }

// Injected into every page; gated by window.__ddCommentOn so normal browsing
// works when comment mode is off. Reports clicks via console-message.
const INJECT = `(function(){
  if(window.__ddInit) return; window.__ddInit=true; window.__ddCommentOn=false;
  var hl=document.createElement('div');
  hl.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #b8895c;background:rgba(184,137,92,.12);display:none;border-radius:3px';
  document.documentElement.appendChild(hl);
  function sel(el){ if(el.id) return '#'+el.id; var path=[]; while(el&&el.nodeType===1&&path.length<5){ var n=el.tagName.toLowerCase(); if(typeof el.className==='string'&&el.className.trim()){ var c=el.className.trim().split(/\\s+/)[0]; if(c) n+='.'+c; } var p=el.parentNode; if(p&&p.children){ var sibs=[].filter.call(p.children,function(s){return s.tagName===el.tagName;}); if(sibs.length>1) n+=':nth-of-type('+(sibs.indexOf(el)+1)+')'; } path.unshift(n); el=p; } return path.join(' > '); }
  document.addEventListener('mousemove',function(e){ if(!window.__ddCommentOn){hl.style.display='none';return;} var el=e.target; if(!el||el===hl) return; var r=el.getBoundingClientRect(); hl.style.display='block'; hl.style.left=r.left+'px'; hl.style.top=r.top+'px'; hl.style.width=r.width+'px'; hl.style.height=r.height+'px'; },true);
  document.addEventListener('click',function(e){ if(!window.__ddCommentOn) return; e.preventDefault(); e.stopPropagation(); var el=e.target; var payload={selector:sel(el),tag:el.tagName.toLowerCase(),text:(el.innerText||'').trim().slice(0,120),url:location.href}; console.log('DDCOMMENT:'+JSON.stringify(payload)); },true);
})();`

const NO_RECENTS: string[] = []

/**
 * Select the field's text on the next frame, once it shows the full URL.
 * Only if it still has focus: select() focuses the input in Chromium, and a
 * late one would pull focus back into a field the user just left.
 */
function selectIfFocused(el: HTMLInputElement): void {
    requestAnimationFrame(() => {
        if (document.activeElement === el) el.select()
    })
}

/** True for a URL the guard would refuse as a top-level page (not http(s) or about:). */
function isNonWeb(url: string): boolean {
    return !!url && !/^(https?:|about:)/i.test(url)
}

export function BrowserPanel(): JSX.Element {
    const sendToAgent = useStore((s) => s.sendToAgent)
    const lastAgent = useStore((s) => s.lastAgentTermId)
    const projectPath = useStore((s) => s.activeProject()?.path ?? "")
    const projectId = useStore((s) => s.activeId ?? "")
    const setBrowserUrl = useStore((s) => s.setBrowserUrl)
    // The stored array itself (stable between renders), never a `?? []` made here.
    const recents = useStore((s) => s.browserState[projectId]?.recents) ?? NO_RECENTS

    const wvRef = useRef<WebviewEl>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const consoleRef = useRef<{ level: number; message: string }[]>([])
    // The src attribute is read once: changing it later would navigate.
    const [initialSrc] = useState(() => useStore.getState().browserState[projectId]?.url ?? START_URL)

    const [pageUrl, setPageUrl] = useState("")
    const [title, setTitle] = useState("")
    const [loading, setLoading] = useState(false)
    const [canBack, setCanBack] = useState(false)
    const [canFwd, setCanFwd] = useState(false)
    const [devtools, setDevtools] = useState(false)
    const [overlay, setOverlay] = useState<Overlay | null>(null)

    // Address field. `draft` is what the user typed since focus, null when not editing.
    const [draft, setDraft] = useState<string | null>(null)
    const [focused, setFocused] = useState(false)
    const [listOpen, setListOpen] = useState(false)
    const [sel, setSel] = useState(-1)
    const [blocked, setBlocked] = useState<null | "input" | "page">(null)
    const selectOnMouseUp = useRef(false)
    // Hover selects only on a real pointer move (hoverSelect.ts): a list opening
    // under a resting mouse must not steal the keyboard's selection.
    const pointerAt = useRef<PointerAt | null>(null)

    const [commentMode, setCommentMode] = useState(false)
    const [comments, setComments] = useState<PageComment[]>([])
    const [pending, setPending] = useState<Omit<PageComment, "id" | "note"> | null>(null)
    const [note, setNote] = useState("")
    const [sent, setSent] = useState(false)

    // Webview events are bound once; they read the current values through refs.
    const projectRef = useRef(projectId)
    projectRef.current = projectId
    const overlayRef = useRef(overlay)
    overlayRef.current = overlay
    const commentRef = useRef(commentMode)
    commentRef.current = commentMode

    const wcId = (): number => {
        try {
            return wvRef.current?.getWebContentsId() ?? -1
        } catch {
            return -1
        }
    }

    /** Navigate; a load that fails is reported by did-fail-load, so the promise is only drained. */
    const load = (url: string): void => {
        try {
            wvRef.current?.loadURL(url).catch(() => undefined)
        } catch {
            /* not attached yet */
        }
    }

    const setComment = (on: boolean): void => {
        setCommentMode(on)
        wvRef.current?.executeJavaScript(`window.__ddCommentOn=${on}`).catch(() => undefined)
    }

    /** Close any overlay, stopping the probe if one was running for it. */
    const closeOverlay = (): void => {
        if (overlayRef.current?.kind === "wait") void window.api.browser.waitStop(wcId()).catch(() => undefined)
        overlayRef.current = null
        setOverlay(null)
    }

    const startWait = (url: string): void => {
        const fail = (): void =>
            setOverlay((o) => (o?.kind === "wait" && o.url === url ? { ...o, phase: "failed" } : o))
        const id = wcId()
        if (id < 0) return fail()
        window.api.browser
            .waitStart(id, url)
            .then((r) => {
                if (!r.ok) fail()
            })
            .catch(fail)
    }

    useEffect(() => {
        const wv = wvRef.current
        if (!wv) return
        let netId = -1
        const syncNav = (): void => {
            try {
                setCanBack(wv.canGoBack())
                setCanFwd(wv.canGoForward())
            } catch {
                /* not attached yet */
            }
        }
        const endChecking = (): void => setOverlay((o) => (o?.checking ? { ...o, checking: false } : o))

        const onDom = (): void => {
            if (netId < 0) {
                try {
                    netId = wv.getWebContentsId()
                    window.api.browser.netAttach(netId)
                } catch {
                    /* ignore */
                }
            }
            wv.executeJavaScript(INJECT).catch(() => undefined)
            wv.executeJavaScript(`window.__ddCommentOn=${commentRef.current}`).catch(() => undefined)
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onConsole = (e: any): void => {
            if (typeof e.message === "string" && e.message.startsWith("DDCOMMENT:")) {
                try {
                    setPending(JSON.parse(e.message.slice("DDCOMMENT:".length)))
                    setNote("")
                } catch {
                    /* ignore */
                }
                return
            }
            // Collect page console output (capped) for the AI payload.
            consoleRef.current.push({ level: e.level ?? 0, message: String(e.message ?? "") })
            if (consoleRef.current.length > 80) consoleRef.current.shift()
        }
        const onStartLoading = (): void => {
            setLoading(true)
            setBlocked((b) => (b === "page" ? null : b))
        }
        const onStopLoading = (): void => {
            setLoading(false)
            syncNav()
            endChecking()
            // A reload of an unchanged title fires no page-title-updated, so the
            // title cleared at did-start-navigation is read back here. Chromium
            // answers the URL when there is no <title>; showTitle drops that.
            try {
                if (!overlayRef.current) setTitle(wv.getTitle())
            } catch {
                /* not attached yet */
            }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onStartNav = (e: any): void => {
            // A stale title must never sit beside a new address.
            if (e.isMainFrame && !e.isInPlace) setTitle("")
        }
        // Electron reports an error page through did-fail-load, never here, so
        // this is a real commit: the one moment an overlay may close (§5.2).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onNavigate = (e: any): void => {
            setPageUrl(e.url)
            setBrowserUrl(projectRef.current, e.url)
            if (overlayRef.current) closeOverlay()
            syncNav()
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onInPage = (e: any): void => {
            if (!e.isMainFrame) return
            setPageUrl(e.url)
            setBrowserUrl(projectRef.current, e.url)
            syncNav()
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onFail = (e: any): void => {
            if (!e.isMainFrame) return
            const url = String(e.validatedURL ?? "")
            const kind = classifyLoadFailure(e.errorCode, url)
            if (kind === "ignore") {
                // A refused non-web page (the guard in main) says so under the
                // field; an aborted web load says nothing.
                if (isNonWeb(url)) setBlocked("page")
                endChecking()
                return
            }
            // The failed address is what the webview now reports as its URL.
            setPageUrl(url)
            setTitle("")
            if (commentRef.current) setComment(false)
            // Not stored: recents are places that loaded (spec §5.2), and a
            // mistyped port would otherwise be suggested for the next 50 visits.
            if (kind === "wait") {
                const next: Overlay = { kind: "wait", url, phase: "waiting", checking: false }
                overlayRef.current = next
                setOverlay(next)
                startWait(url)
            } else {
                if (overlayRef.current?.kind === "wait") void window.api.browser.waitStop(wcId()).catch(() => undefined)
                const next: Overlay = { kind: "error", url, label: errorLabel(e.errorDescription, e.errorCode), checking: false }
                overlayRef.current = next
                setOverlay(next)
            }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onTitle = (e: any): void => setTitle(String(e.title ?? ""))
        const onDevOpen = (): void => setDevtools(true)
        const onDevClose = (): void => setDevtools(false)

        const events: [string, (e: never) => void][] = [
            ["dom-ready", onDom],
            ["console-message", onConsole],
            ["did-start-loading", onStartLoading],
            ["did-stop-loading", onStopLoading],
            ["did-start-navigation", onStartNav],
            ["did-navigate", onNavigate],
            ["did-navigate-in-page", onInPage],
            ["did-fail-load", onFail],
            ["page-title-updated", onTitle],
            ["devtools-opened", onDevOpen],
            ["devtools-closed", onDevClose]
        ]
        for (const [name, fn] of events) wv.addEventListener(name, fn as EventListener)

        const offUp = window.api.browser.onWaitUp((id) => {
            const o = overlayRef.current
            if (id !== wcId() || o?.kind !== "wait") return
            // The overlay stays until this load commits; a fresh failure re-arms it.
            load(o.url)
        })
        const offEnd = window.api.browser.onWaitEnd((id, reason) => {
            if (id !== wcId()) return
            setOverlay((o) =>
                o?.kind === "wait" && o.phase === "waiting"
                    ? { ...o, phase: reason === "timeout" ? "timeout" : "unresolved" }
                    : o
            )
        })
        const offKey = window.api.browser.onKey((id, action) => {
            if (id !== wcId() || useStore.getState().view !== "browser") return
            if (action === "focus-address") focusAddress()
            else hardReload()
        })
        return () => {
            for (const [name, fn] of events) wv.removeEventListener(name, fn as EventListener)
            offUp()
            offEnd()
            offKey()
            if (overlayRef.current?.kind === "wait") void window.api.browser.waitStop(wcId()).catch(() => undefined)
            if (netId >= 0) window.api.browser.netDetach(netId)
        }
        // Bound once for the webview's life; everything mutable is read through refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const focusAddress = (): void => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        // After the field swaps the short form for the full URL.
        selectIfFocused(el)
    }

    const hardReload = (): void => {
        try {
            wvRef.current?.reloadIgnoringCache()
        } catch {
            /* not attached yet */
        }
    }

    // Ctrl+L and Ctrl+Shift+R while focus is in the panel's own chrome. Inside
    // the page they arrive from main instead (onKey above). App.tsx steps aside
    // for Ctrl+Shift+R in this view, as it does for Ctrl+Shift+F in Terminal.
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (useStore.getState().view !== "browser") return
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return
            if (!e.shiftKey && e.code === "KeyL") {
                e.preventDefault()
                focusAddress()
            } else if (e.shiftKey && e.code === "KeyR") {
                // Ignored where the user is typing something else (§10, gating).
                if ((document.activeElement as HTMLElement | null)?.closest(".browser-wait-field, .modal")) return
                e.preventDefault()
                hardReload()
            }
        }
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // The page and its unsent comments belong to the project they were made in.
    // One shared browser kept project A's page (and notes) open after a switch
    // to B, so "→ Agent" could send A's comments into B's session. The URL now
    // lives in the store (browserState); comments stay here, in memory.
    const commentsByProject = useRef<Record<string, PageComment[]>>({})
    const shownFor = useRef(projectId)
    useEffect(() => {
        const prev = shownFor.current
        if (prev === projectId) return
        commentsByProject.current[prev] = comments
        shownFor.current = projectId
        setComments(commentsByProject.current[projectId] ?? [])
        setPending(null)
        closeOverlay()
        setDraft(null)
        setBlocked(null)
        load(useStore.getState().browserState[projectId]?.url ?? START_URL)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId])

    // ---- address field ----
    const rows = useMemo(() => (draft ? suggestionRows(recents, draft) : []), [recents, draft])
    const listVisible = listOpen && focused && rows.length > 0 && !blocked
    const shownText =
        draft ?? (focused ? (pageUrl === "about:blank" ? "" : pageUrl) : displayUrl(pageUrl))
    const indicator = securityIndicator(pageUrl)

    const navigate = (url: string): void => {
        closeOverlay()
        setDraft(null)
        setListOpen(false)
        setSel(-1)
        setBlocked(null)
        load(url)
        // As in every browser, Enter hands focus to the page.
        wvRef.current?.focus()
    }

    const submit = (): void => {
        if (listVisible && sel >= 0 && rows[sel]) return navigate(rows[sel].url)
        const r = resolveInput(draft ?? shownText)
        if (!r) return
        if (r.kind === "blocked") {
            setListOpen(false)
            setBlocked("input")
            return
        }
        navigate(r.url)
    }

    const onFieldKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === "Enter") {
            e.preventDefault()
            submit()
        } else if (e.key === "ArrowDown") {
            if (listVisible) {
                e.preventDefault()
                setSel((i) => Math.min(i + 1, rows.length - 1))
            } else if (draft && rows.length) {
                e.preventDefault()
                setListOpen(true)
                setSel(-1)
            }
        } else if (e.key === "ArrowUp") {
            if (listVisible) {
                e.preventDefault()
                setSel((i) => (i <= 0 ? -1 : i - 1))
            }
        } else if (e.key === "Escape") {
            e.preventDefault()
            if (listVisible) setListOpen(false)
            else if (blocked) setBlocked(null)
            else {
                setDraft(null)
                if (inputRef.current) selectIfFocused(inputRef.current)
            }
        } else if (e.key === "Tab") {
            setListOpen(false)
        }
    }

    // ---- toolbar actions ----
    const guard = (fn: () => void) => (): void => {
        try {
            fn()
        } catch {
            /* not attached yet */
        }
    }
    const goBack = guard(() => {
        if (!canBack) return
        closeOverlay()
        wvRef.current?.goBack()
    })
    const goFwd = guard(() => {
        if (!canFwd) return
        closeOverlay()
        wvRef.current?.goForward()
    })
    const onReload = (e: React.MouseEvent): void => {
        const wv = wvRef.current
        if (!wv) return
        guard(() => {
            if (loading) wv.stop()
            else if (e.shiftKey) wv.reloadIgnoringCache()
            else wv.reload()
        })()
    }
    const toggleDevtools = guard(() => {
        const wv = wvRef.current
        if (!wv) return
        if (wv.isDevToolsOpened()) wv.closeDevTools()
        else wv.openDevTools()
    })
    const retry = (): void => {
        const o = overlayRef.current
        if (!o) return
        const next = { ...o, checking: true }
        overlayRef.current = next
        setOverlay(next)
        load(o.url)
    }
    const stopWaiting = (): void => {
        void window.api.browser.waitStop(wcId()).catch(() => undefined)
        setOverlay((o) => (o?.kind === "wait" ? { ...o, phase: "stopped" } : o))
    }

    const toggleComment = (): void => {
        if (overlay) return
        setComment(!commentMode)
    }

    const addComment = (): void => {
        if (!pending) return
        setComments((c) => [...c, { ...pending, id: crypto.randomUUID(), note: note.trim() }])
        setPending(null)
        setNote("")
    }

    const sendToAI = async (): Promise<void> => {
        if (!comments.length || !lastAgent) return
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
        const problems = consoleRef.current.filter((l) => l.level >= 2).slice(-15)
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

    // ---- derived labels ----
    const n = comments.length
    const canSend = n > 0 && !!lastAgent
    // The frame's one fill: → Agent only while the page is shown (spec §7).
    const agentFill = canSend && !overlay && !sent
    const agentTip = sent
        ? undefined
        : n === 0
          ? "Add a comment first: turn on comment mode and click an element"
          : !lastAgent
            ? "No agent session yet. Start one to send comments"
            : `Send ${n} comment${n === 1 ? "" : "s"} to the agent`
    // Not when it only repeats the address (Chromium's stand-in for a missing <title>).
    const showTitle =
        !!title &&
        !overlay &&
        ![pageUrl, displayUrl(pageUrl), pageUrl.replace(/^https?:\/\//i, "")].includes(title)
    const commentTip = overlay
        ? "Comment mode — unavailable until the page loads"
        : commentMode
          ? "Turn off comment mode"
          : "Comment mode — click an element on the page to annotate it"
    const secure = pageUrl.toLowerCase().startsWith("https:")

    return (
        <div className="browser-panel">
            <div className="browser-bar">
                <div className="browser-group">
                    <button
                        className="icon-action"
                        aria-label="Back"
                        aria-disabled={!canBack || undefined}
                        data-tip={canBack ? "Back" : "Back — no earlier page"}
                        onClick={goBack}
                    >
                        <Icon name="arrowLeft" size={14} />
                    </button>
                    <button
                        className="icon-action"
                        aria-label="Forward"
                        aria-disabled={!canFwd || undefined}
                        data-tip={canFwd ? "Forward" : "Forward — no later page"}
                        onClick={goFwd}
                    >
                        <Icon name="arrowRight" size={14} />
                    </button>
                    <button
                        className="icon-action"
                        aria-label={loading ? "Stop loading" : "Reload"}
                        data-tip={loading ? "Stop loading" : "Reload — Shift+click to reload without the cache"}
                        onClick={onReload}
                    >
                        <Icon name={loading ? "close" : "reload"} size={14} />
                    </button>
                </div>

                <div className="browser-address">
                    {!focused && indicator === "local" && (
                        <span
                            className="browser-sec"
                            data-tip={`Local address, opened over ${secure ? "https" : "http"}`}
                        >
                            Local
                        </span>
                    )}
                    {!focused && indicator === "secure" && (
                        <span className="browser-sec" role="img" aria-label="Loaded over https" data-tip="Loaded over https">
                            <Icon name="lock" size={12} />
                        </span>
                    )}
                    {!focused && indicator === "insecure" && (
                        <span className="browser-sec" data-tip="This page is not using https">
                            Not secure
                        </span>
                    )}
                    <input
                        ref={inputRef}
                        className="browser-url"
                        aria-label="Address"
                        role="combobox"
                        aria-expanded={listVisible}
                        aria-controls="browser-suggest"
                        aria-autocomplete="list"
                        aria-activedescendant={listVisible && sel >= 0 ? `browser-suggest-${sel}` : undefined}
                        aria-invalid={blocked ? true : undefined}
                        aria-describedby={blocked ? "browser-addr-msg" : undefined}
                        spellCheck={false}
                        value={shownText}
                        placeholder="Search or enter an address"
                        onChange={(e) => {
                            const v = e.target.value
                            setDraft(v)
                            setBlocked(null)
                            pointerAt.current = null
                            setSel(-1)
                            setListOpen(v.trim() !== "")
                        }}
                        onKeyDown={onFieldKey}
                        onMouseDown={() => {
                            // The first click selects all, as Ctrl+L does; later clicks place the caret.
                            if (document.activeElement !== inputRef.current) selectOnMouseUp.current = true
                        }}
                        onMouseUp={(e) => {
                            if (!selectOnMouseUp.current) return
                            selectOnMouseUp.current = false
                            e.preventDefault()
                            e.currentTarget.select()
                        }}
                        onFocus={(e) => {
                            setFocused(true)
                            selectIfFocused(e.currentTarget)
                        }}
                        onBlur={() => {
                            setFocused(false)
                            setDraft(null)
                            setListOpen(false)
                            setSel(-1)
                            setBlocked((b) => (b === "input" ? null : b))
                        }}
                    />
                    {listVisible && (
                        <div className="browser-suggest" id="browser-suggest" role="listbox" aria-label="Recent addresses">
                            {rows.map((r, i) => (
                                <div
                                    key={r.url}
                                    id={`browser-suggest-${i}`}
                                    role="option"
                                    aria-selected={i === sel}
                                    className={"browser-suggest-item" + (i === sel ? " sel" : "")}
                                    onMouseMove={(e) => {
                                        const step = pointerStep(pointerAt.current, { x: e.clientX, y: e.clientY })
                                        pointerAt.current = step.at
                                        if (step.moved) setSel(i)
                                    }}
                                    onMouseDown={(e) => {
                                        // Keep focus in the field until navigation.
                                        e.preventDefault()
                                        navigate(r.url)
                                    }}
                                >
                                    <span className="browser-suggest-url">
                                        {r.match ? (
                                            <>
                                                {r.display.slice(0, r.match[0])}
                                                <mark>{r.display.slice(r.match[0], r.match[1])}</mark>
                                                {r.display.slice(r.match[1])}
                                            </>
                                        ) : (
                                            r.display
                                        )}
                                    </span>
                                    {r.local && <span className="browser-suggest-local">Local</span>}
                                </div>
                            ))}
                        </div>
                    )}
                    {blocked && (
                        <div className="browser-addr-msg" id="browser-addr-msg" role="alert">
                            {blocked === "page"
                                ? `A link on this page tried to open a non-web address. ${BLOCKED_REASON}`
                                : BLOCKED_REASON}
                        </div>
                    )}
                </div>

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
                        onClick={toggleDevtools}
                    >
                        <Icon name="code" size={14} />
                    </button>
                    <button
                        className={"icon-action" + (commentMode ? " on" : "")}
                        aria-label="Comment mode"
                        aria-pressed={commentMode}
                        aria-disabled={overlay ? true : undefined}
                        data-tip={commentTip}
                        onClick={toggleComment}
                    >
                        <Icon name="pencil" size={14} />
                    </button>
                </div>

                <button
                    className={agentFill ? "accent" : undefined}
                    aria-label="Send comments to the agent"
                    aria-disabled={!canSend || undefined}
                    data-tip={agentTip}
                    onClick={() => void sendToAI()}
                >
                    {sent ? (
                        <span className="browser-sent">
                            Sent <Icon name="check" size={12} />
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
                    ref={wvRef as unknown as React.Ref<HTMLWebViewElement>}
                    src={initialSrc}
                    partition={BROWSER_PARTITION}
                    style={{ width: "100%", height: "100%" }}
                />
                {commentMode && (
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
                        onRetry={retry}
                        onStopWaiting={stopWaiting}
                    />
                )}
                {overlay?.kind === "error" && (
                    <ErrorOverlay url={overlay.url} label={overlay.label} checking={overlay.checking} onRetry={retry} />
                )}
            </div>

            {comments.length > 0 && (
                <div className="comment-list">
                    {comments.map((c) => (
                        <div key={c.id} className="comment-row">
                            <code className="comment-sel">{c.selector}</code>
                            <span className="comment-note">{c.note || c.text}</span>
                            <span
                                className="tab-close"
                                onClick={() => setComments((cs) => cs.filter((x) => x.id !== c.id))}
                            >
                                ×
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {pending && (
                <Modal onClose={() => setPending(null)} labelledBy="comment-modal-title">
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
                            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) addComment()
                        }}
                    />
                    <div className="modal-actions">
                        <span className="spacer" />
                        <button onClick={() => setPending(null)}>Cancel</button>
                        <button className="accent" onClick={addComment}>
                            Add comment
                        </button>
                    </div>
                </Modal>
            )}
        </div>
    )
}
