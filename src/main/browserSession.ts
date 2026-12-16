import type { Session, WebContents, WebPreferences } from "electron"
import { BROWSER_PARTITION } from "../shared/browserSession"
import { isAllowedTopLevel } from "./browserProbe"

/**
 * Configures the Browser panel's partition session. Call once, after app ready.
 *  - Deny every permission, exactly as the default session does. A fresh
 *    partition does NOT inherit the default session's handlers: without these,
 *    a browsed page could prompt for (and Electron would grant) geolocation,
 *    notifications, camera...
 *  - Refuse `file:` outright, main frame and subresources alike. The
 *    navigation guards in index.ts still apply (they are the only thing that
 *    refuses `data:`), but they act after the fact (a deferred stop() and an
 *    about:blank backstop); this answers the request itself, so the file's
 *    bytes are never read. Scoped to this session only, which is the reason
 *    the partition exists: the default session serves the app from file://.
 */
export function configureBrowserSession(ses: Session): void {
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.protocol.handle("file", () => new Response(null, { status: 403 }))
}

/** Attach-time preferences as `will-attach-webview` hands them over, including
 *  the internal fields a `<webview>` attribute becomes. */
export type WebviewAttachPrefs = WebPreferences & { preloadURL?: string; disablePopups?: boolean }

/**
 * Rewrites a webview's attach-time preferences in place (the object
 * `will-attach-webview` hands main is the one the guest is created from).
 * Forced regardless of what the renderer asked for, so a compromised renderer
 * cannot attach a guest on the default session (file: allowed, the app's own
 * storage), with a preload (node-adjacent code inside a browsed page), or with
 * same-origin off (`disablewebsecurity`, `webpreferences="webSecurity=no"`,
 * `enableblinkfeatures`). `preloadURL` is what a `<webview preload>` attribute
 * becomes; `preload` is the BrowserWindow spelling - both are removed.
 * `disablePopups` is what Electron derives from the `allowpopups` attribute
 * BEFORE this event fires, so clearing the attribute alone would not stick;
 * window.open in the guest is meant to be a no-op.
 */
export function hardenWebviewPreferences(prefs: WebviewAttachPrefs): void {
    delete prefs.preload
    delete prefs.preloadURL
    delete prefs.enableBlinkFeatures
    prefs.partition = BROWSER_PARTITION
    prefs.nodeIntegration = false
    prefs.nodeIntegrationInSubFrames = false
    prefs.contextIsolation = true
    prefs.sandbox = true
    prefs.webSecurity = true
    prefs.allowRunningInsecureContent = false
    prefs.experimentalFeatures = false
    prefs.webviewTag = false
    prefs.disablePopups = true
}

/**
 * The did-navigate backstop's decision for a main-frame commit. `navigatedUrl`
 * is what the event reports - the URL actually fetched - and `shownUrl` is
 * `webContents.getURL()`, the URL the guest now displays. They differ for
 * `view-source:`: the event says `http:...` (or `data:...`) while the guest
 * shows the view-source page, so judging the event alone let a renderer's
 * `loadURL("view-source:data:...")` persist (run-app, 2026-12-17). An empty
 * `shownUrl` is no signal (nothing committed yet) rather than a refusal.
 */
export function isAllowedCommit(navigatedUrl: string, shownUrl: string): boolean {
    return isAllowedTopLevel(navigatedUrl) && (!shownUrl || isAllowedTopLevel(shownUrl))
}

/**
 * The whole `will-attach-webview` decision. Returns false when the guest must
 * not attach (a non-web `src`: the first URL never passes through
 * will-navigate, so this is the only place to refuse it). Otherwise hardens
 * `prefs` in place, drops `allowpopups` from `params`, and returns true.
 */
export function guardWebviewAttach(prefs: WebviewAttachPrefs, params: Record<string, string>): boolean {
    if (params.src && !isAllowedTopLevel(params.src)) return false
    delete params.allowpopups
    hardenWebviewPreferences(prefs)
    return true
}

/**
 * The <webview> `wcId` names, if it is hosted by `sender`; else null.
 *
 * An ADDRESSING check: it keeps one window from steering another's probe or
 * debugger. `fromId` is `webContents.fromId`, passed in so this stays testable.
 */
export function ownWebview(
    sender: { id: number },
    wcId: unknown,
    fromId: (id: number) => WebContents | undefined
): WebContents | null {
    if (typeof wcId !== "number" || !Number.isInteger(wcId)) return null
    const wc = fromId(wcId)
    if (!wc || wc.getType() !== "webview" || wc.hostWebContents?.id !== sender.id) return null
    return wc
}

/** The slice of browserNet the net handlers use; a parameter so tests can record calls. */
export interface NetPort {
    attach(id: number): void
    getRecent(id: number): unknown[]
    detach(id: number): void
}

/**
 * The browser:net* handlers, each gated by `ownWebview` and acting on the
 * RESOLVED webContents id, never on the raw argument. An unowned id answers as
 * "nothing captured" (get) or does nothing (attach, detach).
 */
export function netHandlers(
    fromId: (id: number) => WebContents | undefined,
    net: NetPort
): {
    attach(sender: { id: number }, id: unknown): void
    get(sender: { id: number }, id: unknown): unknown[]
    detach(sender: { id: number }, id: unknown): void
} {
    return {
        attach(sender, id) {
            const wc = ownWebview(sender, id, fromId)
            if (wc) net.attach(wc.id)
        },
        get(sender, id) {
            const wc = ownWebview(sender, id, fromId)
            return wc ? net.getRecent(wc.id) : []
        },
        detach(sender, id) {
            const wc = ownWebview(sender, id, fromId)
            if (wc) net.detach(wc.id)
        }
    }
}
