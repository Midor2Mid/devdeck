import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import {
    startUrl,
    classifyLoadFailure,
    errorLabel,
    retryOnShow,
    waitAfterFailure,
    type WaitPhase
} from "../browserView"
import type { PickedElement } from "../../../shared/browserPick"

// The Browser panel's <webview> lifecycle: navigation state, the waiting and
// error overlays, and the probe that ends a wait. Split out of BrowserPanel so
// the panel is layout and the event wiring lives in one place.

/** The slice of Electron's <webview> the panel calls. Most throw before dom-ready. */
export interface WebviewEl extends HTMLElement {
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
    isLoading(): boolean
    capturePage(): Promise<{ toDataURL(): string }>
}

export type Overlay =
    | { kind: "wait"; url: string; phase: WaitPhase; checking: boolean }
    | { kind: "error"; url: string; label: string; checking: boolean }

export type { PickedElement }

// Comment mode's picker is not injected from here: main runs it in an isolated
// world (src/main/browserPicker.ts, window.api.browser.pick). Nothing in this
// file runs script in the page's main world, where the page could hook it.

/** Longest console message kept for the agent payload (composeFeedback caps it again). */
const CONSOLE_KEEP = 2000

/** How long the "a link tried to open a non-web address" note stays up by itself. */
const PAGE_BLOCKED_MS = 6000

/** True for a URL the guard would refuse as a top-level page (not http(s) or about:). */
function isNonWeb(url: string): boolean {
    return !!url && !/^(https?:|about:)/i.test(url)
}

export interface WebviewCallbacks {
    /** A main-frame, cross-document navigation started: a pending pick is about to end. */
    onNavStart: () => void
    /** A document is ready: comment mode survives navigation, so a pick starts again. */
    onDomReady: () => void
    /** Loading stopped (also after a navigation that never committed). */
    onLoadStop: () => void
    /** An overlay went up: comment mode must switch off (spec §7.7). */
    onOverlay: () => void
    /** Ctrl+L / Ctrl+Shift+R pressed inside the page (forwarded by main). */
    onPageKey: (action: "focus-address" | "hard-reload") => void
}

export function useBrowserWebview(projectId: string, callbacks: WebviewCallbacks) {
    const setBrowserUrl = useStore((s) => s.setBrowserUrl)
    const setBrowserCurrent = useStore((s) => s.setBrowserCurrent)
    const view = useStore((s) => s.view)
    const wvRef = useRef<WebviewEl>(null)
    const consoleRef = useRef<{ level: number; message: string }[]>([])
    // The src attribute is read once: changing it later would navigate.
    const [initialSrc] = useState(() => startUrl(useStore.getState().browserState[projectId]))

    const [pageUrl, setPageUrl] = useState("")
    const [title, setTitle] = useState("")
    const [loading, setLoading] = useState(false)
    const [canBack, setCanBack] = useState(false)
    const [canFwd, setCanFwd] = useState(false)
    const [devtools, setDevtools] = useState(false)
    const [overlay, setOverlay] = useState<Overlay | null>(null)
    const [pageBlocked, setPageBlocked] = useState(false)
    // A load the user asked for, from Enter until it commits, fails or stops.
    // The field shows it and the page area counts it (connectingNote): before
    // this the field went blank for as long as a first load hung.
    // `seq` numbers each Enter: the same address entered twice is two requests,
    // and the first one's rejected loadURL must not end the second's pending.
    const [pending, setPendingState] = useState<{ url: string; at: number; seq: number } | null>(null)
    const pendingRef = useRef(pending)
    const navSeq = useRef(0)
    const setPending = (p: { url: string; at: number; seq: number } | null): void => {
        pendingRef.current = p
        setPendingState(p)
    }
    /** Clear `pending` if it is still the load for `url` (a later Enter owns its own). */
    const endPendingFor = (url: string): void => {
        const p = pendingRef.current
        if (p && sameAddress(p.url, url)) setPending(null)
    }
    /** Clear `pending` if it is still request `seq`. */
    const endPendingSeq = (seq: number): void => {
        if (pendingRef.current?.seq === seq) setPending(null)
    }
    // A pending load belongs to the project it was asked for in.
    useEffect(() => {
        setPending(null)
    }, [projectId])

    // Events are bound once; they read current values through refs.
    const cb = useRef(callbacks)
    cb.current = callbacks
    const projectRef = useRef(projectId)
    projectRef.current = projectId
    const overlayRef = useRef(overlay)
    overlayRef.current = overlay
    // The -324 loop guard (browserView.waitAfterFailure): all-clears in a row
    // whose reload failed, and whether the load in flight is such a reload.
    const upFailures = useRef(0)
    const probeReload = useRef(false)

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

    const showOverlay = (next: Overlay | null): void => {
        overlayRef.current = next
        setOverlay(next)
    }

    /** Close any overlay, stopping the probe if one was running for it. */
    const closeOverlay = (): void => {
        if (overlayRef.current?.kind === "wait") void window.api.browser.waitStop(wcId()).catch(() => undefined)
        showOverlay(null)
    }

    /** A load the user asked for: the loop guard starts again. */
    const freshLoad = (url: string): void => {
        upFailures.current = 0
        probeReload.current = false
        load(url)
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
            cb.current.onDomReady()
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onConsole = (e: any): void => {
            // Collect page console output (capped) for the AI payload. It is
            // page-authored: composeFeedback cleans it before any prompt.
            consoleRef.current.push({ level: e.level ?? 0, message: String(e.message ?? "").slice(0, CONSOLE_KEEP) })
            if (consoleRef.current.length > 80) consoleRef.current.shift()
        }
        const onStartLoading = (): void => {
            setLoading(true)
            setPageBlocked(false)
        }
        const onStopLoading = (): void => {
            setLoading(false)
            setPending(null)
            syncNav()
            cb.current.onLoadStop()
            endChecking()
            // A reload of an unchanged title fires no page-title-updated, so the
            // title cleared at did-start-navigation is read back here. Chromium
            // answers the URL when there is no <title>; the panel drops that.
            try {
                if (!overlayRef.current) setTitle(wv.getTitle())
            } catch {
                /* not attached yet */
            }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onStartNav = (e: any): void => {
            // A stale title must never sit beside a new address.
            if (e.isMainFrame && !e.isInPlace) {
                setTitle("")
                cb.current.onNavStart()
            }
        }
        // Electron reports an error page through did-fail-load, never here, so
        // this is a real commit: the one moment an overlay may close (§5.2).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onNavigate = (e: any): void => {
            setPending(null)
            setPageUrl(e.url)
            setBrowserUrl(projectRef.current, e.url)
            upFailures.current = 0
            probeReload.current = false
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
            const afterProbeUp = probeReload.current
            probeReload.current = false
            const kind = classifyLoadFailure(e.errorCode, url)
            if (kind === "ignore") {
                // A refused non-web page (the guard in main) says so under the
                // field; an aborted web load says nothing - but it is no longer
                // pending, and the note must not keep counting it.
                endPendingFor(url)
                // A load that ended as a download, or under an address the
                // pending one never matched: nothing is loading any more, so
                // nothing is pending, whatever the address said.
                try {
                    if (!wv.isLoading()) setPending(null)
                } catch {
                    /* not attached */
                }
                if (isNonWeb(url)) setPageBlocked(true)
                endChecking()
                return
            }
            // The failed address is what the webview now reports as its URL.
            // Not a recent: recents are places that loaded (spec §5.2).
            setPending(null)
            setPageUrl(url)
            setTitle("")
            cb.current.onOverlay()
            const label = errorLabel(e.errorDescription, e.errorCode)
            if (kind === "wait") {
                // But it is the project's current page: a project switch or a
                // restart comes back to the address being waited on (§7.6).
                setBrowserCurrent(projectRef.current, url)
                const next = waitAfterFailure(upFailures.current, afterProbeUp)
                upFailures.current = next.upFailures
                if (!next.giveUp) {
                    showOverlay({ kind: "wait", url, phase: "waiting", checking: false })
                    startWait(url)
                    return
                }
                // Something answers the connect but never serves the page:
                // waiting again would restart the clock forever.
            }
            if (overlayRef.current?.kind === "wait") void window.api.browser.waitStop(wcId()).catch(() => undefined)
            showOverlay({ kind: "error", url, label, checking: false })
        }
        // A redirect moves the pending load to its new address, so the abort
        // or failure that ends it (validatedURL is the new one) still matches.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onRedirect = (e: any): void => {
            const p = pendingRef.current
            if (e.isMainFrame && p && typeof e.url === "string") setPending({ ...p, url: e.url })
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
            ["did-redirect-navigation", onRedirect],
            ["page-title-updated", onTitle],
            ["devtools-opened", onDevOpen],
            ["devtools-closed", onDevClose]
        ]
        for (const [name, fn] of events) wv.addEventListener(name, fn as EventListener)

        const offUp = window.api.browser.onWaitUp((id) => {
            const o = overlayRef.current
            if (id !== wcId() || o?.kind !== "wait") return
            // The overlay stays until this load commits; a fresh failure re-arms it.
            probeReload.current = true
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
            cb.current.onPageKey(action)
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

    // The page note has no edit or blur to end it, so it ends by itself.
    useEffect(() => {
        if (!pageBlocked) return
        const t = setTimeout(() => setPageBlocked(false), PAGE_BLOCKED_MS)
        return () => clearTimeout(t)
    }, [pageBlocked])

    // A wait that ran out while the view was hidden is tried once more when
    // the user comes to look: the server may have come up in the meantime.
    useEffect(() => {
        if (view !== "browser" || !retryOnShow(overlayRef.current)) return
        const o = overlayRef.current!
        showOverlay({ ...o, checking: true })
        freshLoad(o.url)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view])

    // A project switch stops the probe and shows that project's page.
    const shownFor = useRef(projectId)
    useEffect(() => {
        if (shownFor.current === projectId) return
        shownFor.current = projectId
        closeOverlay()
        setPageBlocked(false)
        freshLoad(startUrl(useStore.getState().browserState[projectId]))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId])

    const guard = (fn: (wv: WebviewEl) => void): void => {
        const wv = wvRef.current
        if (!wv) return
        try {
            fn(wv)
        } catch {
            /* not attached yet */
        }
    }

    return {
        wvRef,
        consoleRef,
        initialSrc,
        pageUrl,
        title,
        loading,
        canBack,
        canFwd,
        devtools,
        overlay,
        pageBlocked,
        pending,
        /** The user edited or dismissed the address: the page-blocked note goes. */
        clearPageBlocked: (): void => setPageBlocked(false),
        wcId,
        /** Open `url` as the user's own navigation; hands focus to the page, as Enter does in a browser. */
        navigate: (url: string): void => {
            closeOverlay()
            setPageBlocked(false)
            const seq = ++navSeq.current
            setPending({ url, at: Date.now(), seq })
            upFailures.current = 0
            probeReload.current = false
            // loadURL rejecting for THIS request (not attached, refused, or
            // aborted by a later Enter) ends it - not a later one to the same address.
            try {
                const p = wvRef.current?.loadURL(url)
                if (p) p.catch(() => endPendingSeq(seq))
                else endPendingSeq(seq)
            } catch {
                endPendingSeq(seq)
            }
            wvRef.current?.focus()
        },
        goBack: (): void =>
            guard((wv) => {
                if (!canBack) return
                closeOverlay()
                wv.goBack()
            }),
        goForward: (): void =>
            guard((wv) => {
                if (!canFwd) return
                closeOverlay()
                wv.goForward()
            }),
        /** Reload, Stop while loading, or a cache-less reload. */
        reload: (ignoreCache: boolean): void =>
            guard((wv) => {
                if (loading) wv.stop()
                else if (ignoreCache) wv.reloadIgnoringCache()
                else wv.reload()
            }),
        hardReload: (): void => guard((wv) => wv.reloadIgnoringCache()),
        /** Give up on the pending load. */
        stop: (): void => {
            setPending(null)
            guard((wv) => wv.stop())
        },
        toggleDevtools: (): void =>
            guard((wv) => {
                if (wv.isDevToolsOpened()) wv.closeDevTools()
                else wv.openDevTools()
            }),
        /** Retry now / Retry: load the overlay's URL again, counted as a fresh wait. */
        retry: (): void => {
            const o = overlayRef.current
            if (!o) return
            showOverlay({ ...o, checking: true })
            freshLoad(o.url)
        },
        stopWaiting: (): void => {
            void window.api.browser.waitStop(wcId()).catch(() => undefined)
            setOverlay((o) => (o?.kind === "wait" ? { ...o, phase: "stopped" } : o))
        }
    }
}

/** Two spellings of one address: Chromium adds the origin's "/" to what was typed. */
function sameAddress(a: string, b: string): boolean {
    const norm = (u: string): string => u.replace(/\/$/, "").toLowerCase()
    return norm(a) === norm(b)
}
