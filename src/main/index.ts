import { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard, Menu } from "electron"
// Separate line: tests/appMenu.test.ts pins the line above verbatim.
import { webContents, nativeTheme } from "electron"
import { join } from "path"
import { mkdirSync, readFileSync } from "fs"
import * as ptyMgr from "./pty"
import { sendFeedbackToAgent, type AgentSendResult } from "./agentSend"
import { writeFeedbackFile } from "./feedbackFile"
import { composeFeedback } from "../shared/browserFeedbackFile"
import { detectGitBash, gitBashProblem } from "./gitBash"
import { readForPaste, pruneOnStartup as prunePastedImages } from "./clipboardRead"
import type { ClipboardPaste, PasteCancelled, PastingState } from "../shared/clipboardPaste"
import { isValidPort, portRangeMessage } from "../shared/ports"
import * as projects from "./projects"
import * as files from "./files"
import { atomicWrite } from "./atomic"
import { loadWorkspace, saveWorkspace } from "./workspace"
import { loadSettings, saveSettings } from "./settings"
import { backgroundForTheme, windowBackground, windowMode } from "../shared/windowBackground"
import { createOsSchemeWatch, parseTitleBarRequest, readOsDark, readOsDarkSync, setTitleBarMode } from "./osScheme"
import * as server from "./server"
import * as tunnel from "./tunnel"
import type { RemoteSession, ServerConfig, ServerDeps, ServerStartResult } from "./server"
import * as devices from "./devices"
import { agentStillThere, answerDecision, decisionFor, forgetDecisions, forgetOnSpawn, publishDecisions, promptWaiting, typeInto, startDecisionRefresh } from "./decisions"
import type { DecisionSnapshot } from "../shared/decision"
import {
    gitStatus,
    getIdentity,
    setIdentity,
    cacheCredential,
    verifyGitHubToken,
    pullLatest
} from "./git"
import { headlineForProject } from "./gitHeadline"
import { readMcp, writeMcp, registerDevdeck, unregisterDevdeck, type McpServer } from "./mcp"
import * as mcpserver from "./mcpserver"
import * as attention from "./attention"
import * as claudeHooks from "./claudeHooks"
import * as agentSessions from "./agentSessions"
// Top-level and eager on purpose: transcripts.ts captures STARTED_AT at module
// load, and that must be main startup, not the first resume.
import * as transcripts from "./transcripts"
import { observedModel } from "./observedModel"
import * as boardActivity from "./boardActivity"
import * as mcptools from "./mcptools"
import * as checks from "./checks"
import * as skills from "./skills"
import * as browserNet from "./browserNet"
import * as browserProbe from "./browserProbe"
import { readDevCommand } from "./devCommand"
import { matchBrowserKey } from "./browserKeys"
import * as aikeys from "./aikeys"
import * as gitpat from "./gitpat"
import * as projectenv from "./projectenv"
import * as netproxy from "./netproxy"
import * as search from "./search"
import * as system from "./system"
import * as shellpath from "./shellPath"
import * as usage from "./usage"
import * as ledger from "./ledger"
import * as triggers from "./triggers"
import type { PipelineTrigger } from "./triggers"
import * as worktrees from "./worktrees"
import * as housekeeping from "./worktreeHousekeeping"
import * as worktreeSize from "./worktreeSize"
import * as touched from "./touchedFiles"
import { removeWorktreeFolder } from "./worktreeRemove"
import { installedFonts } from "./fonts"
import { normDir } from "../shared/paths"
import { chordFor, toAccelerator, type ChordContext } from "../shared/chords"
import { runFsWorker } from "./fsWorker"
import * as changes from "./changes"
import { changeStats } from "./gitNumstat"
import { coalescePerKey } from "./coalesce"
import { createAzurePr } from "./azurepr"
import * as pr from "./pr"
import { loadWindowState, saveWindowState } from "./windowState"
import { clampZoom, isZoomStep, nextZoom, type ZoomStep } from "./zoom"
import * as updater from "./updater"
import * as diagnostics from "./diagnostics"
import * as usageLog from "./usageLog"
import * as ideas from "./ideas"
import * as crashSink from "./crashSink"
import { redact, sanitizeLine } from "./redact"
import { actionAt, cleanUnsaved, closePrompt } from "./closePrompt"
import { busyShells } from "./shellBusy"
import { onRendererLoss, type RendererLoss } from "./rendererLoss"
import { createInstallGate } from "./installGate"
import { createInstallFlow } from "./installFlow"
import * as scrollback from "./scrollback"
import { isScrollbackId } from "../shared/scrollback"
import * as notify from "./notify"
import * as badge from "./badge"
import { configureBrowserSession, guardWebviewAttach, isAllowedCommit, netHandlers, ownWebview as ownedGuest } from "./browserSession"
import { BROWSER_PARTITION } from "../shared/browserSession"
import { pickHandlers } from "./browserPicker"

let mainWindow: BrowserWindow | null = null
// The Changes window refreshes after every stage/unstage, and the numstat
// takes seconds on a big tree; overlapping asks for one cwd share runs.
const sharedChangeStats = coalescePerKey(changeStats)
/** Latched once the user has confirmed a close, or a quit is already running. */
let quitDecided = false
/**
 * The interface zoom, kept here so a reload re-applies the CURRENT factor, not
 * the one the window launched with. Seeded from window.json, saved with it.
 */
let zoomFactor = 1
/**
 * File names of the Editor's unsaved buffers, as last reported by the renderer
 * (`editor:unsaved`). Main asks the close and install questions and the
 * renderer holds the buffers, so the renderer pushes every change here. Reset
 * when the page (re)loads: a reload has already thrown the buffers away.
 */
let unsavedFiles: string[] = []
/** Latched by `teardown()`, so the two paths into it cannot both run it. */
let tornDown = false

/** Push an update status to the renderer, if there is a window to hear it. */
function sendUpdateStatus(payload: unknown): void {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("update:status", payload)
}

/**
 * "Install when agents are done" (installGate.ts). Fed every declared hook
 * signal from `attention.setDeps` below; installs once no live agent is
 * mid-turn by its own declaration, and is cancellable from the renderer.
 */
const installGate = createInstallGate({
    liveAgentSessions: () =>
        ptyMgr
            .liveSessions()
            .flatMap((s) => (s.agentId ? [{ id: s.id, agentId: s.agentId, spawnedAt: ptyMgr.spawnedAt(s.id) }] : [])),
    install: () => updater.install(),
    unsaved: () => unsavedFiles.length,
    report: (s) => {
        if (s.state === "waiting") sendUpdateStatus({ state: "waiting", busy: s.busy, unsaved: s.unsaved })
        // Back to "ready", so the Restart & install button comes back.
        else if (s.state === "cancelled") sendUpdateStatus({ state: "ready", version: updater.downloadedVersion() })
        else if (s.state === "failed") sendUpdateStatus({ state: "error", error: `Install failed: ${s.error}` })
        // "installing": the app is about to quit; nothing to repaint.
    }
})

/**
 * The one interactive way into an update install (installFlow.ts): asks the
 * close dialog's question before the installer is spawned. `updater.install()`
 * alone kills live agents without a word.
 *
 * Async `showMessageBox`, unlike the close handler's sync one: the close handler
 * must answer before the event returns, this does not, and a sync modal blocks
 * the main process — which is where every pane's output flows through.
 */
const installFlow = createInstallFlow({
    liveAgents: () => ptyMgr.liveAgents(),
    unsaved: () => unsavedFiles,
    busy: () => installGate.busy(),
    isWaiting: () => installGate.isWaiting(),
    wait: () => installGate.wait(),
    cancel: () => installGate.cancel(),
    install: () => updater.install(),
    ask: async (p) => {
        const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
        const opts: Electron.MessageBoxOptions = {
            type: "warning",
            message: p.message,
            detail: p.detail,
            buttons: p.buttons,
            // Index 0 is the harmless answer in every prompt (closePrompt.ts):
            // Enter and Esc must never stop an agent.
            defaultId: 0,
            cancelId: 0,
            noLink: true
        }
        return (win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response
    }
})
/**
 * Latched by the crash backstop, so a second throw cannot start the sequence a
 * second time. An exception raised *by* the backstop — inside `teardown()`, or
 * from the modal itself — re-enters this handler, and without the latch that is
 * a dialog stacked on a dialog and a process that never finishes dying.
 */
let backstopFired = false

/** The longest error text the modal will carry. See `crashLine`. */
const CRASH_LINE_CAP = 300

/**
 * One redacted line describing a throw, for the modal.
 *
 * Redacted for the same reason the record is: this string is on the user's
 * screen and therefore in whatever screenshot they send on, and an error
 * message is one of the places a token most often turns up. Capped and
 * flattened to a single line because a native message box given a 50 KB detail
 * is one nobody can read or dismiss.
 */
function crashLine(err: unknown): string {
    const e = err as Error | undefined
    const raw = e?.message ? `${e.name ?? "Error"}: ${e.message}` : String(err)
    const one = redact(sanitizeLine(raw))
    return one.length > CRASH_LINE_CAP ? `${one.slice(0, CRASH_LINE_CAP)}...` : one
}

/**
 * The backstop behind every main-process guard in this app.
 *
 * **It is not a fix and must never be treated as one.** The pty cwd check is
 * the fix for the crash that motivated this; this exists for the *next*
 * unanticipated throw, the one nobody wrote a guard for. What it buys is that
 * the throw becomes evidence a stranger can hand back, instead of Electron's
 * "A JavaScript error occurred in the main process" — a sentence that names no
 * cause, offers no action and leaves nothing behind on disk.
 *
 * **It quits. That is the decision, and continuing was the alternative.**
 * An `uncaughtException` has unwound the stack to an arbitrary frame, so every
 * invariant that was mid-update is left half-updated. In this app that is not
 * abstract: essentially every store here is `load(); mutate; save()` from this
 * process, and a throw between the mutate and the save followed by a *later*
 * successful save writes the half-mutated object over a good file. That is the
 * workspace-destroying failure this codebase already survived once. A handler
 * that swallows the throw and carries on also makes the app assert it is
 * healthy when it does not know that, which is the exact class of false claim
 * the diagnostics record exists to remove. Quitting is also what Electron's own
 * default does, so this replaces the *dialog*, not the outcome.
 *
 * It quits **through `teardown()`**, not through `process.exit`: the pty trees,
 * the WS server and the sink's unflushed repeat counts all need the same
 * shutdown a normal quit gets. A crash is the worst moment to
 * leave a process tree running.
 *
 * Nothing here transmits anything. The record goes to `crashes.jsonl` in
 * userData and to the clipboard when the user asks for it, and nowhere else.
 */
function installCrashBackstop(): void {
    process.on("uncaughtException", (err) => {
        if (backstopFired) return
        backstopFired = true

        // The record first, before anything else is given a chance to fail.
        // `recordMainError` redacts and appends synchronously for a key it has
        // not seen, so the evidence is already on disk if this process is killed
        // before the user dismisses the modal — which on this machine is a real
        // possibility, not a hypothetical (Avast).
        try {
            crashSink.recordMainError("uncaughtException", err)
        } catch {
            // A sink that cannot write must not be the reason the user gets no
            // dialog at all. The record is the better outcome; the dialog is the
            // one the user is actually waiting on.
        }

        // Before the modal, not after: `teardown()` flushes the sink and stops
        // the children, and both must happen even if the modal is never
        // dismissed. `quitDecided` keeps the close prompt from asking "3 agents
        // are still running" on the way out of a crash.
        quitDecided = true
        try {
            teardown()
        } catch {
            // Nothing in teardown is worth blocking the exit for.
        }

        try {
            // `showMessageBoxSync` before `app` is ready throws; a throw during
            // startup is exactly a case this has to survive, so it is checked
            // rather than assumed.
            if (app.isReady()) {
                const options: Electron.MessageBoxSyncOptions = {
                    type: "error",
                    title: "DevDeck",
                    message: "DevDeck hit an error it could not recover from.",
                    detail: [
                        crashLine(err),
                        "",
                        // The affordance is named because it is the whole point
                        // of this dialog, and it is named as it exists *after* a
                        // relaunch: the app is closing, so the button on screen
                        // right now is not the one to press. The crash is on
                        // disk, so the record built next session contains it.
                        'This has been written to DevDeck\'s diagnostics record. Reopen DevDeck, then Settings -> About -> "Copy diagnostics" to put the whole record on your clipboard and paste it to whoever is helping you.',
                        "",
                        "Nothing is sent anywhere. The clipboard is the only way this leaves your machine."
                    ].join("\n"),
                    buttons: ["Close DevDeck"],
                    defaultId: 0,
                    noLink: true
                }
                if (mainWindow && !mainWindow.isDestroyed()) {
                    dialog.showMessageBoxSync(mainWindow, options)
                } else {
                    dialog.showMessageBoxSync(options)
                }
            }
        } catch {
            // A modal that cannot be shown must not turn a crash into a hang.
        }

        // `app.exit` rather than `app.quit`: teardown has already run, and quit
        // would re-enter the window `close` handler on a process whose state is
        // by definition undefined.
        app.exit(1)
    })

    /**
     * Rejections are recorded and are **not** fatal, and both halves are
     * deliberate.
     *
     * A rejection did not unwind anything. One async chain produced a value
     * nobody read; the process's own state is intact, which is the entire basis
     * on which `uncaughtException` above decides to quit and this one decides
     * not to. Main is also full of deliberately fire-and-forget work —
     * `void updater.check()`, the decision refresh, `void mcpserver.stop()` —
     * and closing DevDeck because an update check could not reach GitHub would
     * be strictly worse than what ships today.
     *
     * **Registering this listener suppresses Node's default**, which since Node
     * 15 is to re-raise the rejection as an uncaught exception. That is the
     * behaviour change, stated plainly: an unhandled rejection that would have
     * taken the app down now lands in the diagnostics record instead, and the
     * app keeps running. That trade is only defensible because the record makes
     * the failure visible — a silent catch here would be the lie.
     */
    process.on("unhandledRejection", (reason) => {
        try {
            crashSink.recordMainError("unhandledRejection", reason)
        } catch {
            // Same reasoning as above: the backstop never becomes the crash.
        }
    })
}

// Installed at module scope, before `app.whenReady()`: a throw inside
// `registerIpc()` or `createWindow()` is precisely the kind this has to catch,
// and a handler registered inside the ready callback would be too late for it.
installCrashBackstop()

/**
 * Renderer hardening (per the electron-best-practices security checklist):
 *  - Deny every Chromium permission request - DevDeck needs none (no camera /
 *    mic / geolocation / notifications in the desktop renderer).
 *  - Enforce a strict CSP on the app's own file:// content, so a renderer XSS
 *    can't pull in remote scripts or exfiltrate. Scoped to file:// only, so the
 *    embedded <webview> browser keeps working; skipped under the dev server
 *    (vite HMR needs unsafe-inline/eval + ws).
 */
function applySecurity(): void {
    const ses = session.defaultSession
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    // The Browser panel's own session: same deny-all, plus file: refused.
    configureBrowserSession(session.fromPartition(BROWSER_PARTITION))

    if (process.env["ELECTRON_RENDERER_URL"]) return
    const csp = [
        "default-src 'self'",
        "script-src 'self' blob:", // blob: for Monaco's Vite-bundled web workers
        "style-src 'self' 'unsafe-inline'", // Monaco + inline style attrs
        "img-src 'self' data:", // image-preview tabs, QR codes
        "font-src 'self' data:",
        "connect-src 'self'", // all network egress goes through main via IPC
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'"
    ].join("; ")
    ses.webRequest.onHeadersReceived((details, cb) => {
        // Only the app's own content - never the <webview>'s browsed pages.
        if (!(details.url || "").startsWith("file://")) {
            cb({ responseHeaders: details.responseHeaders })
            return
        }
        cb({
            responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [csp] }
        })
    })
}

/**
 * Keep the main window pinned to the app; deny popups (open http(s) in the
 * system browser instead). The embedded <webview> browser navigates to any
 * http(s) page, but its MAIN FRAME may not leave the web: `file:`, `chrome:`,
 * `data:` and every other non-web scheme are refused (`isAllowedTopLevel`), so
 * an in-page link cannot reach them either, not only the address bar.
 * Subframes are deliberately untouched (pages embed `about:srcdoc`, `blob:`).
 */
function applyNavigationGuards(): void {
    app.on("web-contents-created", (_e, contents) => {
        contents.setWindowOpenHandler(({ url }) => {
            if (/^https?:\/\//i.test(url)) shell.openExternal(url)
            return { action: "deny" }
        })
        if (contents.getType() === "webview") {
            applyWebviewSchemeGuard(contents)
            return
        }
        contents.on("will-navigate", (event, url) => {
            const devUrl = process.env["ELECTRON_RENDERER_URL"]
            const ok = url.startsWith("file://") || (!!devUrl && url.startsWith(devUrl))
            if (!ok) event.preventDefault()
        })
        // The webview's first URL never passes through will-navigate; refuse a
        // non-web `src` before the guest exists. Every guest that does attach is
        // forced onto the browser partition with no preload, whatever the
        // renderer's attributes said.
        contents.on("will-attach-webview", (event, prefs, params) => {
            if (!guardWebviewAttach(prefs, params)) event.preventDefault()
        })
    })
}

/**
 * Three hooks because no single one sees every main-frame navigation:
 * `will-navigate` (page-initiated, cancelable), `will-redirect` (a server
 * redirect, cancelable) and `did-start-navigation` (fires for all, including
 * `loadURL`/`src` changes, but is NOT cancelable - hence `stop()`).
 * `javascript:` URLs never become navigations in Chromium; they are listed in
 * `isAllowedTopLevel`'s refusals for completeness, not because these hooks see them.
 */
function applyWebviewSchemeGuard(contents: Electron.WebContents): void {
    contents.on("will-navigate", (event, url) => {
        if (!browserProbe.isAllowedTopLevel(url)) event.preventDefault()
    })
    contents.on("will-redirect", (event) => {
        if (event.isMainFrame && !browserProbe.isAllowedTopLevel(event.url)) event.preventDefault()
    })
    contents.on("did-start-navigation", (event) => {
        if (!event.isMainFrame || event.isSameDocument) return
        if (browserProbe.isAllowedTopLevel(event.url)) return
        // Deferred: a synchronous stop() inside this event froze the whole app
        // (main and renderer) in a run-app check on 2026-12-16. Without this
        // hook a renderer `loadURL("file:///...")` DID load the file; will-navigate
        // never sees loadURL/src changes, so the hook is needed.
        setImmediate(() => {
            if (!contents.isDestroyed()) contents.stop()
        })
    })
    // Backstop for the race the deferred stop leaves open, and it is not
    // theoretical: a renderer loadURL("data:text/html,hi") committed before the
    // stop ran (run-app, 2026-12-16). Replace any non-web page that committed.
    // Also deferred, for the same reason as the stop.
    contents.on("did-navigate", (_event, url) => {
        if (isAllowedCommit(url, contents.getURL())) return
        setImmediate(() => {
            // Drained: an aborted load rejects, and an unhandled rejection lands in the crash log.
            if (!contents.isDestroyed()) contents.loadURL("about:blank").catch(() => {})
        })
    })
    // Keys typed inside the page go to the guest, never the renderer's window
    // listeners, so the panel's two shortcuts are forwarded from here. Every
    // other key is left to the page (see browserKeys.ts).
    contents.on("before-input-event", (event, input) => {
        const action = matchBrowserKey(input)
        if (!action) return
        const host = contents.hostWebContents
        if (!host || host.isDestroyed()) return
        event.preventDefault()
        host.send("browser:key", contents.id, action)
    })
}

/**
 * Follows the OS light/dark setting for Match system (osScheme.ts). Seeded on
 * the first createWindow, which reads the registry before the window exists.
 */
let osScheme: ReturnType<typeof createOsSchemeWatch> | null = null

function createWindow(): void {
    const saved = loadWindowState()
    // The OS scheme from the registry, not `nativeTheme.shouldUseDarkColors`:
    // once themeSource is set below, that reports our own choice back.
    const settings = loadSettings()
    const osDark = osScheme ? osScheme.current() : readOsDarkSync()
    if (!osScheme) {
        osScheme = createOsSchemeWatch(osDark, {
            read: () => readOsDark(),
            onChange: (dark) => {
                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("theme:osScheme", dark)
            }
        })
    }
    // The title bar is native and paints with the window, so its mode has to
    // be decided before the BrowserWindow exists - set afterwards, the first
    // frame shows a light title bar over a dark theme. The renderer takes over
    // from here through `theme:titleBar`.
    setTitleBarMode(windowMode(settings, osDark))
    mainWindow = new BrowserWindow({
        width: saved.width ?? 1400,
        height: saved.height ?? 900,
        x: saved.x,
        y: saved.y,
        // Re-measured against the labelled deck (2026-09-04) rather than raised.
        // The plan called for 1040 because a fully labelled key row measured
        // 978px in Bauhaus; Bauhaus and CRT are gone, and across all six
        // surviving skins the row is 590.45px - identical in every one, since
        // Chromium's UA stylesheet resets `letter-spacing` on `button` and so
        // Modern Pro's tracking never reaches a deck key. Row + tool cluster +
        // bar chrome is 782.45px against the 886px of CSS width a 900px window
        // actually has here (the frame charges 14px), so nothing overflows and
        // 900 stands. Below 959 the verify group's labels collapse to keep the
        // status region's branch readable - see the media query in styles.css.
        minWidth: 900,
        minHeight: 600,
        // The theme that is about to paint, so a Washi (or Match system, OS
        // light) launch does not flash a dark frame before the renderer's first.
        backgroundColor: windowBackground(settings, osDark),
        title: "DevDeck",
        // Hidden until Alt, decided by the owner (audit2 NEWUSER-16). The bar
        // was kept visible earlier so Ctrl+O and F1 had somewhere to be found,
        // but a Win32 menu bar cannot be themed: it stayed light over every
        // dark theme. Every menu act is also reachable without it - Ctrl+K
        // finds Open folder, projects (Open Recent), Keyboard shortcuts,
        // Glossary and About; Exit is the window's close button - and the
        // shortcuts list (F1) says that Alt shows the menu.
        autoHideMenuBar: true,
        webPreferences: {
            preload: join(__dirname, "../preload/index.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: true
        }
    })

    if (saved.maximized) mainWindow.maximize()
    // Coming back from the Settings app is when a scheme change is most likely
    // to have happened; the poll (inactive unless Match system is on) covers
    // the rest. `poke` is a no-op while the watch is off.
    mainWindow.on("focus", () => void osScheme?.poke())

    // electron-vite injects ELECTRON_RENDERER_URL in dev (vite dev server).
    if (process.env["ELECTRON_RENDERER_URL"]) {
        mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"])
    } else {
        mainWindow.loadFile(join(__dirname, "../renderer/index.html"))
    }

    // Chromium does not keep a file:// page's zoom across launches, so the
    // saved factor is put back on every load (a reload included).
    zoomFactor = clampZoom(saved.zoom)
    mainWindow.webContents.on("did-finish-load", () => {
        mainWindow?.webContents.setZoomFactor(zoomFactor)
    })

    // A main-frame (re)load starts with an empty Editor, whatever was last
    // reported. `did-navigate` is main-frame only and fires on reload.
    mainWindow.webContents.on("did-navigate", () => {
        unsavedFiles = []
    })
    // A crashed or hung renderer can neither report `[]` nor show the wait's
    // cancel button (rendererLoss.ts).
    const lost = (kind: RendererLoss): void => {
        const act = onRendererLoss(kind, installGate.isWaiting())
        if (act.clearUnsaved) unsavedFiles = []
        if (act.cancelWait) installGate.cancel()
    }
    mainWindow.webContents.on("render-process-gone", () => lost("gone"))
    mainWindow.on("unresponsive", () => lost("unresponsive"))

    // The window-close shell check's answer, consumed by the close it was for.
    let shellCheck: { busy: Record<string, string[]> } | null = null
    let shellChecking = false
    mainWindow.on("close", (e) => {
        // Main is the only process that can refuse a close, and until now it was
        // the only one that did not know whether anything was running. `Ctrl+W`
        // on a pane the user thought was a tab took the whole window, and every
        // agent in it, with no way back.
        if (!quitDecided) {
            // Which shells are running something takes a child process to
            // find out (shellBusy.ts), and this handler must decide now. So
            // the first close is refused, the check runs, and the window is
            // closed again with the answer in hand. A close arriving while the
            // check runs is absorbed by the same check.
            if (!shellCheck) {
                const ids = ptyMgr.liveShellIds()
                if (ids.length > 0) {
                    e.preventDefault()
                    if (!shellChecking) {
                        shellChecking = true
                        void busyShells(ids, { shellPid: ptyMgr.shellPidOf })
                            .catch(() => ({}) as Record<string, string[]>)
                            .then((busy) => {
                                shellChecking = false
                                shellCheck = { busy }
                                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
                                else shellCheck = null
                            })
                    }
                    return
                }
            }
            // One answer per close: the next close checks again.
            const busyNow = shellCheck ? Object.values(shellCheck.busy) : []
            shellCheck = null
            const prompt = closePrompt(ptyMgr.liveAgents(), unsavedFiles, busyNow)
            // `showMessageBoxSync` blocks, so a second close cannot arrive
            // mid-question; and a confirmed close latches `quitDecided`, so the
            // app can never be made unquittable by this handler.
            if (prompt && mainWindow) {
                const choice = dialog.showMessageBoxSync(mainWindow, {
                    type: "warning",
                    message: prompt.message,
                    detail: prompt.detail,
                    buttons: prompt.buttons,
                    // Index 0 is Cancel: Enter and Esc keep everything running.
                    defaultId: 0,
                    cancelId: 0,
                    noLink: true
                })
                // Dispatch on the action name, not the index; an index the
                // prompt does not know is treated as Cancel.
                const action = actionAt(prompt, choice)
                if (action === "cancel") {
                    e.preventDefault()
                    return
                }
                if (action === "minimize") {
                    // The close is refused and nothing is latched: the next
                    // close asks again. No tray — the taskbar button is the way
                    // back, and the dialog said what still stops the agents.
                    e.preventDefault()
                    mainWindow.minimize()
                    return
                }
            }
            quitDecided = true
        }
        if (mainWindow) saveWindowState(mainWindow, zoomFactor)
    })
}

/**
 * The one command channel from the menu to the renderer.
 *
 * Deliberately a single named channel with a discriminated payload rather than
 * one channel per menu item: the renderer registers one listener, and adding a
 * menu act does not widen the bridge. Everything main can ask for this way is
 * something the renderer already does on its own.
 */
export type MenuCommand = { command: "project:activate"; projectId: string } | { command: "palette:open" }

function sendMenuCommand(cmd: MenuCommand): void {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send("menu:command", cmd)
}

/**
 * Replay one of the renderer's own chords, from the menu.
 *
 * The menu lives in this process; every act it offers lives in the other one.
 * Projects are held in the renderer store, which adopts main's `projects.json`
 * as the *reply* to an IPC it initiated - so main opening the folder dialog by
 * itself would write a project the window on screen never hears about, and
 * `contextBridge` (correctly) exposes no channel for main to push a command
 * the other way. Until one exists, the honest bridge is the keystroke: the
 * renderer already owns these chords, `shortcuts.ts` already publishes them,
 * and this adds no IPC surface at all.
 *
 * Every item that uses this therefore carries `registerAccelerator: false` -
 * the chord belongs to the renderer, and letting Electron register it too
 * would fire the item AND the renderer's handler, i.e. two folder dialogs.
 */
function sendChord(keyCode: string, modifiers: Array<"control" | "shift"> = ["control"]): void {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const wc = mainWindow.webContents
    wc.sendInputEvent({ type: "keyDown", keyCode, modifiers })
    wc.sendInputEvent({ type: "keyUp", keyCode, modifiers })
}

/** View > Zoom, and the renderer's Ctrl+= / Ctrl+- / Ctrl+0 outside the Terminal view. */
function stepZoom(step: ZoomStep): number {
    if (!mainWindow || mainWindow.isDestroyed()) return zoomFactor
    zoomFactor = nextZoom(mainWindow.webContents.getZoomFactor(), step)
    mainWindow.webContents.setZoomFactor(zoomFactor)
    // Saved now, not only on close: a crash or a killed process would otherwise
    // forget a size the user chose on purpose.
    saveWindowState(mainWindow, zoomFactor)
    return zoomFactor
}

/**
 * The renderer's own most-recently-used project order, for File -> Open Recent.
 *
 * Main cannot derive this: recency lives in the renderer's `projectMru` (that
 * is where a switch is recorded), and `projects.json` knows only when a project
 * was ADDED. A submenu built from the file would have been in the wrong order
 * while calling itself Recent, so the previous menu deliberately shipped
 * without one. The renderer pushes the order instead, and the menu is rebuilt
 * when it changes.
 */
let recentProjects: { id: string; name: string }[] = []
/** The renderer's view, as far as the menu's chord labels care (shared/chords.ts). */
let menuChordCtx: ChordContext = { terminalView: false }

/** Version facts for Help -> About. Nothing here leaves the machine. */
function aboutDetail(): string {
    return [
        `Version ${app.getVersion()}`,
        `Electron ${process.versions.electron} - Chromium ${process.versions.chrome} - Node ${process.versions.node}`,
        "",
        "A terminal-first cockpit for the projects you already have.",
        "",
        'For a copy of what this install is doing: Settings -> About -> "Copy diagnostics".',
        "Nothing is sent anywhere. The clipboard is the only way anything leaves your machine."
    ].join("\n")
}

/**
 * The application menu.
 *
 * It exists because `Ctrl+O` - the first thing a Windows user tries - was a
 * dead end: this file never imported `Menu`, so Electron installed its own
 * default and the app had no File menu, no Help, and no visible home for any
 * chord it does support.
 *
 * Two things asked for are deliberately NOT here, and both are absences rather
 * than oversights:
 *
 * - **Open Recent.** DevDeck's recent-project order is the renderer's MRU
 *   (localStorage, `projectMru.ts`), and activating one project by id needs a
 *   command channel main does not have. A submenu built from `projects.json`
 *   would be in the wrong order and could only open a picker anyway, so the
 *   menu points at the picker that IS MRU-ordered - Find Anything (Ctrl+K).
 * - **Close Project.** There is no such act in the app: `setActive` takes a
 *   string, the store has no path back to "no active project", and the thing
 *   that does exist is Remove, which forgets the project entirely. A menu item
 *   labelled Close that removed a project would be a lying label.
 *
 * Replacing Electron's default menu also drops its `Ctrl+Shift+I` DevTools
 * item - a chord this app binds to the prompt composer, so the two were
 * sharing it. In dev the toggle comes back on F12, which nothing else uses.
 */
function buildAppMenu(): void {
    const isDev = !!process.env["ELECTRON_RENDERER_URL"]
    const menu = Menu.buildFromTemplate([
        {
            label: "&File",
            submenu: [
                {
                    label: "&Open Folder...",
                    accelerator: "CmdOrCtrl+O",
                    registerAccelerator: false,
                    click: () => sendChord("o")
                },
                {
                    // Same name as the topbar pill and F1. The label names the
                    // chord that opens the palette in the current view (Ctrl+K,
                    // or Ctrl+Shift+P where a terminal owns Ctrl+K), and the
                    // click is a command, not a replayed Ctrl+K: replayed into
                    // a focused terminal, Ctrl+K went to the shell.
                    label: "&Find Anything...",
                    accelerator: toAccelerator(chordFor("palette", menuChordCtx)),
                    registerAccelerator: false,
                    click: () => sendMenuCommand({ command: "palette:open" })
                },
                {
                    label: "Open &Recent",
                    // Disabled rather than empty: an item that opens a blank
                    // popup says nothing about why it is blank.
                    enabled: recentProjects.length > 0,
                    submenu: recentProjects.map((p) => ({
                        label: p.name,
                        // The renderer activates it, not main: `setActiveProject`
                        // records MRU, restores that project's remembered view
                        // and persists - main writing `activeId` on its own
                        // would move the window's state behind its back. A
                        // project whose folder is missing still activates, the
                        // same as everywhere else: a marker is not a gate.
                        click: () => sendMenuCommand({ command: "project:activate", projectId: p.id })
                    }))
                },
                { type: "separator" },
                // Not `role: "quit"`: that calls `app.quit()`, whose
                // `before-quit` latches `quitDecided` before the window is
                // asked, so Exit killed running agents without the prompt.
                // Closing the window goes through the close handler's question.
                {
                    label: "E&xit",
                    click: () => {
                        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
                        else app.quit()
                    }
                }
            ]
        },
        {
            // Not Electron's zoom roles: those register the chords with the
            // system, and a registered accelerator fires even when the page
            // handles the key - in the Terminal view Ctrl+= is the terminal's
            // text size (TerminalView.tsx), so one press would zoom both. The
            // renderer owns the chords (App.tsx) and the menu only shows them.
            label: "&View",
            submenu: [
                {
                    label: "Zoom &In",
                    accelerator: toAccelerator(chordFor("zoomIn", menuChordCtx)),
                    registerAccelerator: false,
                    click: () => void stepZoom(1)
                },
                {
                    label: "Zoom &Out",
                    accelerator: toAccelerator(chordFor("zoomOut", menuChordCtx)),
                    registerAccelerator: false,
                    click: () => void stepZoom(-1)
                },
                {
                    label: "&Actual Size",
                    accelerator: toAccelerator(chordFor("zoomReset", menuChordCtx)),
                    registerAccelerator: false,
                    click: () => void stepZoom(0)
                }
            ]
        },
        {
            label: "&Help",
            submenu: [
                {
                    label: "&Keyboard Shortcuts",
                    accelerator: "F1",
                    registerAccelerator: false,
                    click: () => sendChord("F1", [])
                },
                {
                    label: "&Glossary",
                    accelerator: "Shift+F1",
                    registerAccelerator: false,
                    click: () => sendChord("F1", ["shift"])
                },
                ...(isDev
                    ? ([
                          {
                              label: "Toggle &Developer Tools",
                              accelerator: "F12",
                              click: () => mainWindow?.webContents.toggleDevTools()
                          },
                          { type: "separator" }
                      ] as Electron.MenuItemConstructorOptions[])
                    : []),
                {
                    label: "&About DevDeck",
                    click: () => {
                        const opts: Electron.MessageBoxOptions = {
                            type: "info",
                            title: "About DevDeck",
                            message: "DevDeck",
                            detail: aboutDetail(),
                            buttons: ["Close"],
                            noLink: true
                        }
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            void dialog.showMessageBox(mainWindow, opts)
                        } else {
                            void dialog.showMessageBox(opts)
                        }
                    }
                }
            ]
        }
    ])
    Menu.setApplicationMenu(menu)
}

function registerIpc(): void {
    // --- Terminals (fire-and-forget streaming) ---
    // Broadcast all pty output to the window; the WS server subscribes separately.
    ptyMgr.ptyEvents.on("data", (d) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("pty:data", d)
    })
    // A paste cut short by later input (main/ptyWriteQueue.ts). Without this
    // the truncation is silent; the pane turns it into a toast.
    ptyMgr.ptyEvents.on("pasteCancelled", (d: PasteCancelled) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("pty:pasteCancelled", d)
    })
    // Paste start/stop, so the approval buttons and broadcast can refuse a
    // write the queue would consume instead of reporting it sent.
    ptyMgr.ptyEvents.on("pasting", (d: PastingState) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("pty:pasting", d)
    })
    // What shell actually launched, for the diagnostics record's resolved half.
    // pty.ts is the only place that knows whether the renderer's resolution or
    // `defaultShell()` won, and it announces it rather than importing a recorder.
    ptyMgr.ptyEvents.on("spawn", (d: { file: string; args: string[] }) => {
        diagnostics.noteShellSpawn(d.file, d.args)
    })
    // A new process under an id starts a new stream: what the old one answered
    // (and where) must not judge the new one's prompts.
    forgetOnSpawn(ptyMgr.ptyEvents)
    ptyMgr.ptyEvents.on("exit", (d: { id: string; exitCode: number; stale?: boolean }) => {
        // Recorded for every exit including a stale one: a stale exit is still a
        // process that really died with that code, and the diagnostics question
        // is "what have this machine's panes been dying with", not "which id is
        // live". The most recent always wins.
        diagnostics.notePtyExit(d.exitCode)
        // A session that ended is not waiting on an answer any more, so its
        // decision goes with it — otherwise a card minted seconds before the
        // exit stays tappable and fires a keystroke at a dead pty. `stale` is a
        // restart's predecessor dying late: that id is live again under a new
        // process, and clearing it would drop the new screen's decision.
        if (!d.stale) forgetDecisions(d.id)
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("pty:exit", d)
    })
    ipcMain.on("pty:create", (e, opts) => {
        // Merge env, lowest→highest precedence: the project's env vars (decrypted
        // here), then the renderer's extras (model), then the agent API key
        // (decrypted here). Plaintext secrets never leave the main process.
        const env: Record<string, string> = {
            ...(opts.projectId ? projectenv.envMap(opts.projectId) : {}),
            ...(opts.env ?? {})
        }
        if (opts.agentId && opts.keyEnv) {
            const key = aikeys.getKey(opts.agentId)
            if (key) env[opts.keyEnv] = key
        }
        // LAST, so nothing above can shadow it. These three vars are facts
        // DevDeck asserts about itself - which pane this is, where its hooks
        // post, and the token they authenticate with - and a project env var
        // called DEVDECK_SESSION must not be able to redirect another pane's
        // attention signals. Empty when the MCP server is off, which is the
        // default: no server, no hook endpoint, nothing to advertise.
        //
        // Here rather than in TerminalPane's `extraEnv` because a component is
        // the wrong owner for it. That one runs for agent PRESETS only, so a
        // shell pane the user then types `claude` into gets nothing; and main
        // is the only layer that knows both the live server port and the pty id
        // at the moment of the spawn. See mcpserver.hookEnv.
        Object.assign(env, mcpserver.hookEnv(opts.id, !!opts.agentId))
        // A Claude agent pane gets `--settings <DevDeck hooks file>` while the
        // listener is up, so it reports working / waiting / done itself. Here,
        // next to hookEnv, for the same reason: only main knows at this instant
        // whether the server is live and the file is on disk. The path is
        // DevDeck's own, never a client string; see shared/hookLaunch.ts.
        // Rewritten for this spawn (S4), so the flag never points at a file
        // something else edited since the listener started.
        const hooksPath = claudeHooks.hooksPathForSpawn(
            app.getPath("userData"),
            mcpserver.status(),
            opts.initialCommand,
            !!opts.agentId
        )
        opts = {
            ...opts,
            initialCommand: claudeHooks.hookedInitialCommand(
                opts.initialCommand,
                !!opts.agentId,
                opts.shell?.file || ptyMgr.defaultShell().file,
                hooksPath
            )
        }
        // Whether this id already had output BEFORE the create decides if the
        // replay below is a re-attach or an echo. A spawn that fails writes its
        // corpse notice during `createPty` and emits it live on the shared `data`
        // event - to every window and every remote client - so replaying the
        // buffer afterwards printed the notice a SECOND time, beneath the
        // "[process exited: 1]" line that came between them. Only a session that
        // existed before this call has a screen worth re-sending.
        const prior = ptyMgr.getBuffer(opts.id)
        ptyMgr.createPty({ ...opts, env })
        // Replay the buffer to the requesting window (per-client re-attach).
        // Read AFTER the create, because a restart over a corpse clears it and
        // must not re-print the dead process's screen over the live one.
        // `replayOf`, not `getBuffer`: the tail still batched in pty.ts goes out
        // on the live stream this pane already listens to, after this replay.
        const buf = ptyMgr.replayOf(opts.id)
        // `replay: true` is the one thing the renderer cannot work out for
        // itself, and every attempt to infer it has produced a false claim about
        // an agent. These bytes are a TRANSCRIPT: they were printed at some
        // point in the past, classified when they arrived live (the store's pty
        // listener is app-wide and permanent, so it hears every chunk whether or
        // not a pane is mounted), and are being resent only so a remounted xterm
        // has something to draw. Read as news they announce a question that was
        // answered minutes ago - see src/renderer/src/store.ts's bell branch and
        // tests/ptyReplay.test.ts. Main is the only side that knows, so main
        // says so.
        if (buf && prior && !e.sender.isDestroyed())
            e.sender.send("pty:data", { id: opts.id, data: buf, replay: true })
    })
    // --- Pipeline file-triggers ---
    triggers.onTriggerFired((triggerId) => {
        if (mainWindow && !mainWindow.isDestroyed())
            mainWindow.webContents.send("trigger:fired", { triggerId })
    })
    ipcMain.handle("triggers:apply", (_e, list: PipelineTrigger[]) => {
        // Confine each watch to an open project root.
        const ok = (list ?? []).filter((t) => inProject(t.projectPath))
        triggers.applyTriggers(ok)
    })

    ipcMain.on("pty:input", (_e, payload: unknown) => {
        // Through typeInto: a prompt answered by hand is spent like a tapped one.
        const p = payload as { id?: unknown; data?: unknown } | null
        if (p && typeof p.id === "string" && typeof p.data === "string") typeInto(p.id, p.data)
    })
    // The Browser's feedback for an agent: written to a file in the project,
    // and only a fixed line naming it typed - after main has checked an agent
    // is there and nothing is waiting to be answered (agentSend.ts).
    ipcMain.handle(
        "pty:sendFeedbackToAgent",
        (e, termId: unknown, projectPath: unknown, input: unknown): Promise<AgentSendResult> => {
            if (!mainWindow || e.sender !== mainWindow.webContents) return Promise.resolve({ ok: false, reason: "invalid" })
            return sendFeedbackToAgent(termId, projectPath, input, {
                isLivePty: ptyMgr.isLivePty,
                isPasting: ptyMgr.isPasting,
                // The decision gate's probe: on "gone" it also retires the
                // pane's decision, so a stale prompt left on the dead agent's
                // screen is not re-published and does not end the renderer's
                // AGENT EXITED record (agentGone.ts) a refresh later.
                agentAlive: (id) => agentStillThere(id),
                // Every page field through the same credential redaction the
                // diagnostics record uses; URLs lose query and fragment in compose.
                compose: (fb) => composeFeedback(fb, { redactLine: (l) => redact(l) }),
                promptWaiting,
                // An open project only; the writer checks the folder resolves inside it.
                saveFeedback: (root, body) => (inProject(root) ? writeFeedbackFile(root, body) : { refused: "outside" }),
                write: typeInto
            })
        }
    )
    ipcMain.on("pty:resize", (_e, { id, cols, rows }) => ptyMgr.resizePty(id, cols, rows))
    // Which of these panes' shells are running something (shellBusy.ts), so
    // closing one can ask first. Unknown ids, agents and idle shells are absent.
    ipcMain.handle("pty:busy", (_e, ids: unknown) => {
        const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string").slice(0, 200) : []
        return busyShells(list, { shellPid: ptyMgr.shellPidOf }).catch(() => ({}))
    })
    ipcMain.on("pty:kill", (_e, { id }) => {
        ptyMgr.killPty(id)
        // The renderer kills a pty only when its pane is closed for good (a
        // restart reuses the id over a corpse without a kill), so this is the
        // one place that knows a pane's saved output has no future.
        scrollback.remove(id)
    })
    // --- Saved shell output (shared/scrollback.ts, main/scrollback.ts) ---
    // Main window only. A snapshot is accepted only for a pane that is running
    // a plain shell right now: never an agent (its CLI replays), and never a
    // pane already closed, so a capture still in flight cannot resurrect it.
    ipcMain.handle("scrollback:save", (e, id: unknown, text: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return false
        if (!isScrollbackId(id) || !ptyMgr.isShellSession(id)) return false
        return scrollback.put(id, text)
    })
    // What a snapshot is made from: main's own kept buffer for the session and
    // the size it was drawn at. Main's buffer, not the pane's xterm, because
    // only main has every byte for a pane that is not mounted, and because
    // the pane's xterm also holds the restored block from LAST run - which
    // would otherwise be saved again and nest one run inside the next.
    ipcMain.handle("scrollback:source", (e, id: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return null
        if (!isScrollbackId(id) || !ptyMgr.isShellSession(id)) return null
        const size = ptyMgr.sizeOf(id)
        if (!size) return null
        return { buffer: ptyMgr.getBuffer(id), cols: size.cols, rows: size.rows, sizes: ptyMgr.sizeLogOf(id) }
    })
    // A pane that already has a session this run is a remount or a renderer
    // reload: its own buffer replays, and last run's output would sit above
    // this run's under a heading that says otherwise.
    ipcMain.handle("scrollback:read", (e, id: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return { kind: "none" }
        if (!isScrollbackId(id) || ptyMgr.hasSession(id)) return { kind: "none" }
        return scrollback.read(id)
    })
    ipcMain.handle("scrollback:prune", (e, keep: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return 0
        return scrollback.prune(keep)
    })
    ipcMain.handle("scrollback:clear", (e) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return 0
        return scrollback.clearAll()
    })
    // Read-only: a held pane fetches its own corpse rather than being pushed it
    // through pty:data, which the renderer treats as proof of life.
    ipcMain.handle("pty:buffer", (_e, id: string) => ptyMgr.bufferOf(id))

    // --- Desktop notifications ---
    // Raised from main because the renderer's own Notification is denied by
    // applySecurity()'s permission handler and dropped silently - measured, see
    // notify.ts. A click raises the window here (a background renderer cannot
    // do that for itself) and the session id goes on to the renderer, which
    // jumps to it.
    notify.onNotifyActivate((termId) => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
        mainWindow.webContents.send("notify:activate", { termId })
    })
    ipcMain.handle("notify:state", () => notify.notifyState())
    ipcMain.handle("notify:attention", (_e, p) => notify.showAttention(p))

    // --- Taskbar badge (Windows overlay icon) ---
    // The same wants-you count the deck bar and Mission read, for the moment
    // the window is not on screen at all. One handler and no state of its own:
    // the renderer pushes the number it has just rendered, this hands it to the
    // taskbar, and what comes back is whether that was even possible - see
    // badge.ts for what this process can and cannot know about the result.
    ipcMain.handle("badge:set", (_e, p) => badge.setBadge(mainWindow, p))
    ipcMain.handle("zoom:step", (e, step: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return zoomFactor
        return isZoomStep(step) ? stepZoom(step) : zoomFactor
    })
    ipcMain.handle("zoom:get", (e) => (mainWindow && e.sender === mainWindow.webContents ? zoomFactor : null))

    // --- Projects ---
    ipcMain.handle("projects:list", () => projects.listProjects())
    ipcMain.handle("projects:add", () => projects.addProject(mainWindow!))
    ipcMain.handle("projects:remove", (_e, id: string) => projects.removeProject(id))
    ipcMain.handle("projects:setActive", (_e, id: string) => projects.setActive(id))
    ipcMain.handle("projects:setGroup", (_e, { id, group }) => projects.setGroup(id, group))
    ipcMain.handle("projects:setMeta", (_e, { id, meta }) => projects.setMeta(id, meta))
    ipcMain.handle("projects:addPath", (_e, path: string) => projects.addProjectByPath(path))
    // Takes no path from the renderer: it probes the projects already in the
    // store, so this cannot be asked whether an arbitrary path exists.
    ipcMain.handle("projects:probe", () => projects.probeProjects())
    // The renderer owns recency; the menu only renders it. Capped and coerced
    // because a menu label is a string and nothing here should be able to grow
    // the File menu without bound.
    ipcMain.on("menu:setRecent", (_e, list: { id: string; name: string }[]) => {
        const next = (Array.isArray(list) ? list : [])
            .slice(0, 8)
            .map((p) => ({ id: String(p?.id ?? ""), name: String(p?.name ?? "") }))
            .filter((p) => p.id && p.name)
        // Rebuilding the whole menu is the only way Electron offers to change a
        // submenu, so skip it when nothing actually moved - this fires on every
        // project switch.
        const same =
            next.length === recentProjects.length &&
            next.every((p, i) => p.id === recentProjects[i].id && p.name === recentProjects[i].name)
        if (same) return
        recentProjects = next
        buildAppMenu()
    })
    // The view decides which chord a menu label may name (shared/chords.ts).
    // Rebuilt only on a real change: this fires on every view switch.
    ipcMain.on("menu:setContext", (_e, ctx: { terminalView?: unknown }) => {
        const next: ChordContext = { terminalView: ctx?.terminalView === true }
        if (next.terminalView === menuChordCtx.terminalView) return
        menuChordCtx = next
        buildAppMenu()
    })
    // --- Title bar follows the theme (osScheme.ts) ---
    // One validated payload: the mode the renderer just painted, and whether
    // Match system wants OS changes reported. A shape check, not a security
    // boundary - the worst a bad value could do is pick the title bar's colour
    // - so anything that is not exactly that is ignored, and only the main
    // window's own page may set it (webviews share ipcMain).
    ipcMain.on("theme:titleBar", (e, payload: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return
        const req = parseTitleBarRequest(payload)
        if (!req) return
        setTitleBarMode(req.mode)
        osScheme?.setActive(req.followOs)
        // What shows before the renderer repaints after a resize or maximise.
        // Validated separately so an older payload without it still sets the
        // title bar.
        const bg = backgroundForTheme((payload as { theme?: unknown }).theme)
        if (bg) mainWindow.setBackgroundColor(bg)
    })
    // The OS scheme, read now, for the renderer's load(): it cannot ask
    // `prefers-color-scheme`, which reports themeSource once that is set.
    ipcMain.handle("theme:osScheme", () => readOsDark())
    ipcMain.handle("projects:relocate", (_e, id: string) =>
        projects.relocateProject(id, mainWindow!)
    )

    // --- Workspace (terminal layout persistence) ---
    ipcMain.handle("workspace:load", () => loadWorkspace())
    ipcMain.on("workspace:save", (_e, data) => saveWorkspace(data))

    // --- Settings ---
    ipcMain.handle("settings:load", () => loadSettings())
    ipcMain.on("settings:save", (_e, data) => saveSettings(data))

    // --- Corporate proxy (mutates process.env; new children inherit it) ---
    ipcMain.on("netproxy:apply", (_e, cfg: netproxy.ProxyConfig) => netproxy.applyProxy(cfg))

    // --- Clipboard (via Electron's module — the renderer's deny-all permission
    //     handler blocks navigator.clipboard, so terminal copy/paste routes here) ---
    ipcMain.handle("clipboard:read", () => clipboard.readText())
    // The terminal's paste read: text, an Explorer file list, or an image saved
    // to a temp PNG (main/clipboardRead.ts). The IPC arguments are dropped on
    // purpose - there is nothing a renderer may choose here, not even where the
    // image goes - and readForPaste never throws.
    // Main window only, like the other handlers that touch the disk: each call
    // can write a temp file.
    ipcMain.handle("clipboard:readForPaste", (e): ClipboardPaste => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return { kind: "empty" }
        return readForPaste()
    })
    // `handle`, not `on`, and it reports whether the write actually landed.
    //
    // This used to be fire-and-forget, which meant nothing in the renderer could
    // ever learn that a copy had failed — so every "Copied" message in the app
    // was a claim made without evidence. That is the defect the 0.10.0 audit
    // already caught once, when four of them were lying because
    // `navigator.clipboard.writeText` is blocked by this app's deny-all
    // permission handler (which is why this bridge exists at all). A refused
    // state the UI can render but nothing can trigger is the same lie one layer
    // up, so the bridge has to be able to say no.
    //
    // The proof is a read-back rather than a return value: `clipboard.writeText`
    // returns `void` and throws only for the grossest failures, while the real
    // Windows failure mode — another process holding the clipboard open — leaves
    // the call looking successful. Comparing what came back is the only thing
    // that actually knows.
    //
    // The write and its read-back are one critical section. They are not atomic
    // against each other: two writes in flight with DIFFERENT text meant the
    // second write landed before the first read-back, so the first call
    // compared its own text against someone else's and reported failure for a
    // write that had succeeded. Measured at nine false failures in ten parallel
    // writes, and reachable by double-clicking Copy diagnostics - where each
    // click's text differs because the record carries a timestamp. Serializing
    // costs nothing (a clipboard write is microseconds) and removes a whole
    // class of false negative from every caller of the bridge.
    let clipboardChain: Promise<void> = Promise.resolve()
    ipcMain.handle("clipboard:write", (_e, text: unknown): Promise<boolean> => {
        // Refuse a non-string rather than coercing it. `String(text ?? "")` put
        // "[object Object]" on the clipboard and returned `true` - a lie in a
        // bridge that exists to be able to say no. Every caller today passes a
        // string, so this changes nothing now; it is closed before a second
        // caller arrives rather than after.
        if (typeof text !== "string") {
            console.error("[clipboard] refused a non-string write:", typeof text)
            return Promise.resolve(false)
        }
        const value = text
        const run = clipboardChain.then((): boolean => {
            try {
                clipboard.writeText(value)
                return clipboard.readText() === value
            } catch (err) {
                console.error("[clipboard] write failed:", err)
                return false
            }
        })
        // The chain must never reject or every later write inherits it.
        clipboardChain = run.then(
            () => undefined,
            () => undefined
        )
        return run
    })

    // --- AI agent keys (encrypted at rest; injected at pty spawn) ---
    ipcMain.handle("ai:setKey", (_e, { agentId, key }: { agentId: string; key: string }) =>
        aikeys.setKey(agentId, key)
    )
    ipcMain.handle("ai:status", () => aikeys.status())
    ipcMain.handle("ai:clearKey", (_e, agentId: string) => aikeys.clearKey(agentId))

    // --- Git PATs (encrypted at rest; cached into Git's credential store on demand) ---
    ipcMain.handle("git:setPat", (_e, { accountId, pat }: { accountId: string; pat: string }) =>
        gitpat.setPat(accountId, pat)
    )
    ipcMain.handle("git:patStatus", () => gitpat.status())
    ipcMain.handle("git:clearPat", (_e, accountId: string) => gitpat.clearPat(accountId))
    ipcMain.handle(
        "git:cacheCredential",
        (_e, { accountId, host, username }: { accountId: string; host: string; username: string }) =>
            cacheCredential(host, username, gitpat.getPat(accountId))
    )
    ipcMain.handle("git:verifyPat", (_e, accountId: string) =>
        verifyGitHubToken(gitpat.getPat(accountId))
    )

    // --- Per-project env vars (encrypted at rest; injected at pty spawn) ---
    ipcMain.handle("projectEnv:get", (_e, projectId: string) => projectenv.getEnv(projectId))
    ipcMain.handle(
        "projectEnv:set",
        (_e, { projectId, pairs }: { projectId: string; pairs: projectenv.EnvPair[] }) =>
            projectenv.setEnv(projectId, pairs)
    )

    // --- App / auto-update (electron-updater + GitHub release feed) ---
    ipcMain.handle("app:version", () => app.getVersion())
    // While an install is waiting for agents, check/download are refused: their
    // events would overwrite the renderer's "waiting" with "checking",
    // "available" (a Download button for the update already armed) or "error".
    // The current state is re-sent instead, so the caller still sees the wait.
    const whileWaiting = (): { ok: boolean } => {
        const unsaved = unsavedFiles.length
        sendUpdateStatus({ state: "waiting", busy: installGate.busy().length, ...(unsaved ? { unsaved } : {}) })
        return { ok: true }
    }
    ipcMain.handle("update:check", () => (installGate.isWaiting() ? whileWaiting() : updater.check()))
    ipcMain.handle("update:download", () => (installGate.isWaiting() ? whileWaiting() : updater.download()))
    // Never straight to `updater.install()`: see `installFlow`.
    ipcMain.handle("update:install", () => installFlow.request())
    ipcMain.handle("update:cancelWait", () => installGate.cancel())
    // The Editor's unsaved files, for the close and install questions above.
    // Sanitised: a malformed report reads as "none" and cannot block a close.
    ipcMain.on("editor:unsaved", (e, files: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return
        unsavedFiles = cleanUnsaved(files)
        // A waiting install may have been held only by these; re-check now
        // rather than on the next poll tick.
        if (installGate.isWaiting()) installGate.check()
    })

    // --- Remote / mobile server ---
    // Session metadata lives in the renderer; it pushes a snapshot here, and the
    // server reads that snapshot + relays new-session requests back to the renderer.
    let latestSessions: RemoteSession[] = []
    const serverDeps: ServerDeps = {
        getSessions: () => latestSessions,
        requestNewSession: (projectId, shell, reqId) => {
            if (mainWindow && !mainWindow.isDestroyed())
                mainWindow.webContents.send("mobile:new", { projectId, shell: !!shell, reqId })
            // No window to start it in: say so now rather than never.
            else if (reqId) server.answerNew(reqId, "no-window")
        },
        requestOpenSession: (termId) => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("mobile:open", termId)
        },
        onTunnelConnection: () => tunnel.noteConnection()
    }
    const sendDecisions = (snapshot: DecisionSnapshot): void => {
        if (mainWindow && !mainWindow.isDestroyed())
            mainWindow.webContents.send("decisions:changed", snapshot)
    }
    // Main re-reads the screens on its own clock, not only when the renderer
    // pushes. A status push cannot be the only trigger: a session already
    // flagged attention whose pane is off screen takes no status transition
    // when more output arrives (store.ts's pty handler), so nothing would push,
    // and the tile would keep offering the answer to the PREVIOUS question —
    // on the one surface whose Approve button does not re-check the screen
    // before typing. See REFRESH_MS for why one second.
    // The phone is on the same clock as the tile. `publishDecisions` only calls
    // back when the decision snapshot actually changed, so this rebroadcasts
    // the session list exactly when a card should appear, change or clear --
    // not once a second. Without it the desktop got the fix above and the phone
    // did not: a pane already in attention takes no status transition when the
    // agent asks its NEXT question, so nothing would push, and the phone would
    // keep showing the previous question's buttons. Tapping one is refused
    // ("moved-on", decisions.ts), so this is staleness, not a hole -- but a
    // button that fails is exactly what the remote card exists to replace.
    const onDecisionsChanged = (snapshot: DecisionSnapshot): void => {
        sendDecisions(snapshot)
        if (server.isRunning()) server.broadcastSessions(serverDeps)
    }
    startDecisionRefresh(() => latestSessions, onDecisionsChanged)
    // This snapshot is NOT only the remote server's input any more: it is the
    // status half of what main needs to classify permission prompts, and the
    // desktop's own Mission Control tile reads main's answer. So the renderer
    // pushes it whether or not the remote server is on — see App.tsx, where the
    // `remote.enabled` gate on this call had to go for exactly that reason.
    ipcMain.on("mobile:sessions", (_e, sessions: RemoteSession[]) => {
        latestSessions = sessions
        // Forced: the renderer asked, so it gets an answer even if nothing
        // changed. A renderer that just reloaded has an empty cache, and
        // deduplicating its first push would leave it that way.
        publishDecisions(sessions, sendDecisions, true)
        if (server.isRunning()) server.broadcastSessions(serverDeps)
    })
    // The renderer's answer to a phone "+ Agent" / "+ Shell". Only a code
    // travels; server.ts owns the words the phone shows.
    ipcMain.on("mobile:newResult", (_e, r: unknown) => {
        const o = (r ?? {}) as { reqId?: unknown; reason?: unknown }
        if (typeof o.reqId !== "string") return
        server.answerNew(o.reqId, typeof o.reason === "string" ? o.reason : undefined)
    })
    ipcMain.handle("decisions:for", (_e, id: string) => decisionFor(String(id)))
    ipcMain.handle("decisions:answer", (_e, termId: string, decisionId: string, send: string) =>
        answerDecision(String(termId), String(decisionId), String(send))
    )
    ipcMain.handle("server:start", async (_e, cfg: ServerConfig): Promise<ServerStartResult> => {
        // Settings validates the field, but a settings.json edited by hand (or
        // written before the check) can still carry 0 or 99999. Refuse it here,
        // in words, rather than letting listen() pick a random port for 0.
        if (!isValidPort(cfg?.port)) return { ok: false, reason: portRangeMessage(cfg?.port) }
        try {
            await server.start(cfg, serverDeps)
            // "Anywhere": the server is on loopback; the tunnel is what the
            // phone reaches. Any other mode makes sure no tunnel is left up.
            if (cfg.bind === "tunnel") await tunnel.start(cfg.port)
            else tunnel.stop()
            return { ok: server.isRunning() }
        } catch (err) {
            // A refused start (e.g. tunnel -> tailscale with no tailnet) leaves
            // the previous server up; it must not also leave a public tunnel
            // up behind a mode the user just switched away from.
            if (cfg.bind !== "tunnel") tunnel.stop()
            // chooseBind's refusal (e.g. "tailscale" requested, no tailnet) lands
            // here as a rejected promise from server.start() — surface the reason
            // verbatim rather than letting it become an unhandled rejection the
            // panel can't show.
            return { ok: false, reason: (err as Error)?.message ?? String(err) }
        }
    })
    ipcMain.handle("server:stop", () => {
        tunnel.stop()
        server.stop()
        return false
    })
    ipcMain.handle("server:status", () => ({
        running: server.isRunning(),
        boundHost: server.boundAddress(),
        ...server.localAddresses(),
        tunnel: tunnel.getStatus()
    }))
    // Sign in for "Anywhere". Opens the browser; resolves when the CLI finishes.
    ipcMain.handle("tunnel:login", (_e, provider: unknown) =>
        tunnel.login(provider === "microsoft" ? "microsoft" : "github")
    )
    ipcMain.handle("tunnel:refresh", () => tunnel.refreshAccount())

    // --- Paired remote devices ---
    // `devices:list` returns RemoteDevice[] only — devices.ts's toPublic()
    // builds each record field-by-field so a device token can never ride
    // along, and `expireForTest` (a test-only escape hatch that could keep a
    // device alive past its idle window) is deliberately not wired to any
    // handler here.
    ipcMain.handle("devices:list", (_e, ttlDays: number) => devices.listDevices(ttlDays))
    ipcMain.handle("devices:rename", (_e, { id, name }: { id: string; name: string }) =>
        devices.renameDevice(id, name)
    )
    // Revocation intentionally lets a write failure throw across IPC rather
    // than reporting success on a device that's still paired — see the
    // comment on revokeDevice itself. The store write must land before the
    // socket close: closing first and then having the write fail would leave
    // the device still paired (able to re-pair the same cookie's dead session
    // notwithstanding) while its live connection is already gone — the write
    // is the actual security boundary, the socket close is what makes it take
    // effect immediately instead of on the device's next connection attempt.
    ipcMain.handle("devices:revoke", (_e, id: string) => {
        devices.revokeDevice(id)
        server.closeDeviceSockets(id)
    })
    ipcMain.handle("devices:pairingToken", () => devices.pairingToken())
    ipcMain.handle("devices:regeneratePairingToken", () => devices.regeneratePairingToken())
    // One-way settings migration: a legacy plaintext remote.token becomes the
    // pairing token once, then the renderer drops it from settings.json - but
    // only once devices.setPairingToken's return value confirms that actually
    // happened (see its own comment): a resolved promise alone isn't proof.
    ipcMain.handle("devices:migrateLegacyToken", (_e, token: string) => devices.setPairingToken(token))

    // --- MCP server (DevDeck's own tools, exposed to agent CLIs) ---
    // Every dep reads fresh on each tool call so an agent always sees the current
    // state — the projects open now, the pages captured now — not a snapshot from
    // when the server started.
    const mcpDeps: mcptools.McpDeps = {
        projects: () =>
            projects.listProjects().projects.map((p) => ({ id: p.id, name: p.name, path: p.path })),
        browserPages: () => browserNet.attachedPages(),
        consoleLog: (id, limit) => browserNet.getConsole(id, limit),
        networkLog: (id, limit) => browserNet.getRecent(id, limit)
    }
    // The hook route's two halves: which sessions are live (main owns the pty
    // registry, so main owns the correlation) and where a matched signal goes.
    // Wired once, before the server can start, so a hook that arrives on the
    // first millisecond of a start is not silently dropped.
    attention.setDeps({
        liveSessions: () => ptyMgr.liveSessions(),
        emit: (signal) => {
            // No queue and no retry. A declaration is a statement about a
            // session's state RIGHT NOW; replaying one at a window that was not
            // there to hear it would be the replayed-transcript defect again,
            // in a new place. If the window is gone the signal is gone, and the
            // pty's own bytes still classify the session.
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send("attention:declared", signal)
            }
            // A declared Stop is the only thing that lets a waiting update
            // install while an agent is open (installGate.ts).
            installGate.noteSignal(signal)
        },
        // Only the exact session-env branch calls this (see attention.ts), so the
        // store never holds a guess. The store is a no-op-on-unchanged write.
        recordSession: (termId, cliSessionId, cwd, agentId) =>
            agentSessions.record(termId, cliSessionId, cwd, agentId),
        // Non-state facts (session start, sub-agent start/stop). Same no-queue
        // rule as `emit`: a fact for a window that is gone is gone.
        emitFact: (fact) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send("attention:fact", fact)
            }
        }
    })
    // The hooks file follows the listener (main/claudeHooks.ts): written for the
    // live port once a start has really bound, removed on stop or failure. Done
    // BEFORE the handler returns, so a renderer that awaits the start (the
    // consent click) spawns its pane with the file already on disk.
    const userData = app.getPath("userData")
    claudeHooks.syncHooksFile(userData, mcpserver.status())
    ipcMain.handle("mcpsrv:start", async (_e, cfg: { port: number; token: string }) => {
        // Same defence as server:start: never listen on a port outside the range.
        if (!isValidPort(cfg?.port)) return { ok: false, error: portRangeMessage(cfg?.port), ...mcpserver.status() }
        const res = await mcpserver.start(cfg, mcpDeps)
        claudeHooks.syncHooksFile(userData, mcpserver.status())
        return { ...res, ...mcpserver.status() }
    })
    ipcMain.handle("mcpsrv:stop", async () => {
        await mcpserver.stop()
        claudeHooks.syncHooksFile(userData, mcpserver.status())
        return mcpserver.status()
    })
    ipcMain.handle("mcpsrv:status", () => mcpserver.status())

    // --- Pipeline ground-truth checks (command gates) ---
    // This channel spawns a shell, so it gets the same confinement every other
    // path-taking channel has. Reaching it needs a renderer XSS, which already
    // owns window.api wholesale - this is hygiene, not a wall, and it is here
    // because "runs a command in a directory you name" should never be the one
    // channel that doesn't say which directories are allowed.
    ipcMain.handle("checks:run", (_e, { cwd, command, timeoutMs }) => {
        guardRepo(cwd)
        return checks.runCheck(cwd, command, allowedRepoRoots(), timeoutMs)
    })
    ipcMain.handle("mcpsrv:token", () => mcpserver.generateToken())
    ipcMain.handle("mcpsrv:register", (_e, { cwd, port }) => {
        guardRepo(cwd)
        registerDevdeck(cwd, port)
        return readMcp(cwd)
    })
    ipcMain.handle("mcpsrv:unregister", (_e, cwd: string) => {
        guardRepo(cwd)
        unregisterDevdeck(cwd)
        return readMcp(cwd)
    })

    // Generic open-file picker (returns "" if cancelled).
    ipcMain.handle(
        "dialog:pickFile",
        async (_e, filters?: { name: string; extensions: string[] }[]) => {
            const res = await dialog.showOpenDialog(mainWindow!, {
                title: "Select a file",
                properties: ["openFile"],
                filters: filters ?? [{ name: "All files", extensions: ["*"] }]
            })
            return res.canceled ? "" : (res.filePaths[0] ?? "")
        }
    )

    // --- Files (editor) ---
    // Confine all filesystem access to within an added project (defense in depth).
    const inProject = (p: string): boolean =>
        files.isWithinRoots(
            p,
            projects.listProjects().projects.map((x) => x.path)
        )
    const guardPath = (p: string): void => {
        if (!inProject(p)) throw new Error("Path is outside any open project.")
    }
    ipcMain.handle("fs:readDir", (_e, dir: string) => {
        guardPath(dir)
        return files.readDir(dir)
    })
    ipcMain.handle("fs:allFiles", (_e, root: string) => {
        guardPath(root)
        return files.allFiles(root)
    })

    // --- Cross-project search --- (confined to registered project roots)
    ipcMain.handle("search:code", (_e, { query }: { query: string }) => search.code(query))

    // --- Ambient system state (Docker + listening ports) ---
    ipcMain.handle("system:info", () => system.info())

    // --- Diagnostics (a record for a clipboard; see main/diagnostics.ts) ---
    //
    // Two channels, in the `ledger` shape: a fire-and-forget `on` for the write
    // and a `handle` for the read.
    //
    // **`diagnostics:report` is not a file write, and that is the whole design
    // of this channel.** A compromised renderer can invoke any channel directly,
    // so the crash lane must not hand it a way to put arbitrary bytes in an
    // arbitrary place. It gets three bounded strings — a source label, a message
    // and a component stack — and nothing else. Main owns the origin (a renderer
    // cannot claim an error happened in main), the timestamp, the caps, the
    // redaction, the dedupe key, the file path, the format of the line, and how
    // many reports per second it will accept. There is no path parameter and no
    // content parameter, so the worst a hostile renderer achieves is filling a
    // rate-limited, capped, deduped, self-compacting log with strings of its
    // choosing — which is what the channel is for.
    //
    // `on` rather than `handle` for the same reason as `ledger:append`: this is
    // called from inside an error boundary that has already failed once, and an
    // awaitable (therefore rejectable) call there would put the recorder between
    // the user and their crash screen.
    // The payload is unwrapped inside `reportIpc`, not in this parameter list:
    // a destructure here answers a non-object payload with a TypeError, which is
    // not a refusal. Same reasoning, and the same module-level home, as
    // `probeIpc` — so the refusal is somewhere a test can call it.
    ipcMain.on("diagnostics:report", (_e, payload: unknown) => {
        diagnostics.reportIpc(payload)
    })
    // No arguments, deliberately: a parameter here would be a way to steer what
    // the record contains or where it is read from, and the record's contents
    // are supposed to be knowable in advance. Answers `{ ok: false }` when the
    // log exists and could not be read — which is a different answer from an
    // empty record, and the UI must render it differently.
    ipcMain.handle("diagnostics:record", () => diagnostics.buildRecord())

    // The payload is unwrapped with `?.` and passed on as `unknown`: usageLog's
    // `track` is the validator (exact allow-list match, bounded `n`, rate cap),
    // so a malformed or hostile payload is refused there, not by a destructure
    // that would throw.
    ipcMain.on("usageLog:track", (_e, p: { name?: unknown; n?: unknown } | null | undefined) => {
        usageLog.track(p?.name, p?.n)
    })
    ipcMain.handle("usageLog:clear", () => usageLog.clearUsage())

    // --- Ideas report (main/ideas.ts) ---
    // Every payload is shape-checked in ideas.ts (ids: exactly the shapes main
    // issues - report `YYYY-MM-DD[-N]`, idea 10 hex; decision from a closed
    // set; bounded reason/title) and a bad one answers false/null rather than
    // throwing. These are input-shape checks,
    // not a security boundary: the renderer already has the app. `generate`
    // works whether or not the feature is enabled; `enabled` gates only the
    // automatic run.
    ipcMain.handle("ideas:status", () => ideas.getStatus())
    ipcMain.handle("ideas:list", () => ideas.listReports())
    ipcMain.handle("ideas:get", (_e, id: unknown) => ideas.getReport(id))
    ipcMain.handle("ideas:generate", () => ideas.generate())
    ipcMain.handle("ideas:decisions", () => ideas.decisions())
    ipcMain.handle("ideas:cancel", () => ideas.cancelRun())
    ipcMain.handle("ideas:decide", (_e, p: unknown) => ideas.decideIpc(p))
    ipcMain.handle("ideas:markRead", (_e, id: unknown) => ideas.markReadIpc(id))

    // --- Agent-CLI presence probe (a login-shell PATH walk; see main/shellPath.ts) ---
    // The preset list lives in the renderer, so it comes in over the wire and
    // nothing about its shape is trusted; `probe` sanitises it. Only `runMode:
    // "agent"` presets get an answer at all.
    // The payload is unwrapped inside `probeIpc`, not in this parameter list: a
    // destructure here answers a non-object payload with a TypeError, which is
    // not a refusal, and it does it upstream of the `sanitize` that exists to
    // refuse. See the note on `probeIpc`.
    ipcMain.handle("probe:commands", (_e, payload: unknown) => shellpath.probeIpc(payload))

    // --- Token usage + cost (parsed from Claude Code's local transcripts) ---
    ipcMain.handle("usage:tokens", (_e, sinceDays?: number) => usage.tokenUsage(sinceDays))
    // --- Which conversation a restored pane belongs to ---
    // Read-only from the renderer's side except `forget`, which is how a pane
    // whose recorded transcript is no longer on disk tells main to drop the binding.
    // Arguments arrive untyped from the renderer: refuse anything but strings,
    // and never destructure a payload that might not be an object.
    ipcMain.handle("agentSessions:all", () => agentSessions.all())
    ipcMain.on("agentSessions:forget", (_e, termId: unknown) => {
        if (typeof termId === "string") agentSessions.forget(termId)
    })
    // The renderer names a pane and nothing else: the transcript path comes from
    // main's own hook-recorded binding, and only the main window may ask.
    ipcMain.handle("agentSessions:model", (e, payload: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return null
        if (!payload || typeof payload !== "object") return null
        const { termId, resumedId } = payload as Record<string, unknown>
        if (typeof termId !== "string" || !termId || termId.length > 128) return null
        // Shape-checked again inside (SESSION_ID_RE); anything else is no hint.
        const hint = typeof resumedId === "string" && resumedId.length <= 128 ? resumedId : undefined
        return observedModel(termId, hint, mcpserver.status().running)
    })
    ipcMain.handle("transcripts:list", (_e, cwd: unknown) =>
        typeof cwd === "string" ? transcripts.listSessions(cwd) : null
    )
    // --- Task-board card activity ---
    // The watch list is untrusted: parseWatchList refuses a malformed one whole,
    // and its cwd only selects a folder under ~/.claude/projects by encoding.
    ipcMain.on("boardActivity:watch", (_e, entries: unknown) => {
        const list = boardActivity.parseWatchList(entries)
        if (list) boardActivity.setWatchList(list)
    })
    boardActivity.onActivity((cardId, summary) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("boardActivity:changed", cardId, summary)
    })
    ipcMain.handle("transcripts:preview", (_e, payload: unknown) => {
        if (!payload || typeof payload !== "object") return null
        const { cwd, sessionId } = payload as Record<string, unknown>
        return typeof cwd === "string" && typeof sessionId === "string"
            ? transcripts.lastExchange(cwd, sessionId)
            : null
    })
    ipcMain.handle(
        "usage:window",
        (_e, { projectPath, from, to }: { projectPath: string; from: number; to: number }) =>
            usage.costInWindow(projectPath, from, to)
    )

    // --- Run ledger (durable record of what each run cost) ---
    // Append is `on`, not `handle`: the renderer writes a record at the moment a
    // card completes or a pipeline finishes, and must not have to await - or
    // handle a rejection from - the thing that only records what already happened.
    // appendRun swallows and logs its own failures.
    // Validated on the way in with the same predicate readRuns applies on the way
    // out: this store is append-only, so a malformed line is permanent, and a
    // renderer bug handing over `undefined` would write the literal "undefined".
    ipcMain.on("ledger:append", (_e, rec: unknown) => {
        if (ledger.isValidRunRecord(rec)) ledger.appendRun(rec)
        else console.error("[ledger] refused a record that is not a RunRecord")
    })
    ipcMain.handle("ledger:read", (_e, limit?: unknown) => {
        // Clamped: readRuns slices from the newest end, so a negative limit would
        // quietly return the OLDEST rows instead of the requested newest ones.
        const n =
            typeof limit === "number" && Number.isFinite(limit)
                ? Math.max(0, Math.floor(limit))
                : undefined
        return ledger.readRuns(n)
    })
    // No ledger:clear channel. clearRuns exists (the tests use it), but wiring it
    // end-to-end put a one-call wipe of an append-only history on the bridge with
    // no caller and no confirm behind it - a surface that can only ever be used
    // by accident.

    // --- Git ---
    ipcMain.handle("git:status", (_e, cwd: string) => gitStatus(cwd))
    // Mission's per-project line. Takes a project ID, not a path, so the
    // renderer can only ask about folders the user registered - see
    // headlineForProject. Local reads only; it never fetches.
    ipcMain.handle("git:headline", (_e, projectId: unknown) => headlineForProject(projectId))
    ipcMain.handle("git:getIdentity", (_e, cwd: string) => getIdentity(cwd))
    ipcMain.handle("git:setIdentity", (_e, { cwd, identity }) => setIdentity(cwd, identity))

    // A repo path is allowed if it's an open project, or inside an open
    // project's managed worktree sibling folder.
    const repoRoots = (): string[] => projects.listProjects().projects.map((x) => x.path)
    /** Every directory a repo operation may touch, as one list - open projects
        plus their managed worktree siblings. Handed whole to callees that have
        to re-check for themselves (checks.runCheck), so the allowed set is
        defined in exactly one place. */
    const allowedRepoRoots = (): string[] => {
        const roots = repoRoots()
        return [...roots, ...roots.map((r) => worktrees.worktreeBase(r))]
    }
    const isAllowedRepo = (cwd: string): boolean =>
        files.isWithinRoots(cwd, allowedRepoRoots())
    const guardRepo = (cwd: string): void => {
        if (!isAllowedRepo(cwd)) throw new Error("Path is outside any open project.")
    }

    ipcMain.handle("git:pull", (_e, cwd: string) => {
        guardRepo(cwd)
        return pullLatest(cwd)
    })

    // --- Git worktrees ---
    ipcMain.handle("git:worktrees", (_e, repoPath: string) => {
        guardPath(repoPath)
        return worktrees.listWorktrees(repoPath)
    })
    ipcMain.handle("git:worktreeAdd", (_e, { repoPath, branch, base }) => {
        guardPath(repoPath)
        return worktrees.addWorktree(repoPath, branch, base)
    })
    // Housekeeping. Where a pane is running comes from main's own pty table,
    // never from the renderer: the "never remove a folder a terminal is in"
    // rule is only as good as its source.
    const liveCwds = (): string[] => ptyMgr.liveSessions().map((x) => x.cwd)
    ipcMain.handle("git:worktreeReport", (_e, repoPath: string) => {
        guardPath(repoPath)
        return housekeeping.worktreeReport(repoPath, liveCwds())
    })
    // Sizes only for this repo's own non-main, reachable worktrees, read back
    // from git - the renderer names the repo, never the folders to walk.
    ipcMain.handle("git:worktreeSizes", async (_e, arg: unknown) => {
        const { repoPath, refresh } = (arg ?? {}) as { repoPath?: unknown; refresh?: unknown }
        if (typeof repoPath !== "string") throw new Error("Path is outside any open project.")
        guardPath(repoPath)
        const r = await worktrees.listWorktrees(repoPath)
        if (!r.ok) return {}
        return worktreeSize.worktreeSizes(housekeeping.sizablePaths(r.list), refresh === true)
    })
    // Both removal doors go through removeWorktreeFolder: removeTree deletes
    // the folder in a worker without ever following a link (git's delete AND
    // Node 24's rmSync both follow junctions and wipe the target), then git
    // only drops its record. No timeout worth the name: killing a delete
    // halfway helps nobody, so it gets 30 minutes.
    const workerRm = async (p: string): Promise<void> => {
        const res = (await runFsWorker<{ ok: boolean; code?: string }>("remove", [p], 30 * 60_000)).get(p)
        if (!res) throw Object.assign(new Error("remove worker gave no answer"), { code: "EWORKER" })
        if (!res.ok) throw Object.assign(new Error("remove failed"), { code: res.code })
    }
    const remover: housekeeping.Remover = (repo, wtPath, opts) =>
        removeWorktreeFolder(repo, wtPath, opts, undefined, workerRm)
    const unpack = (arg: unknown): { repoPath: string; path: unknown } => {
        const { repoPath, path } = (arg ?? {}) as { repoPath?: unknown; path?: unknown }
        if (typeof repoPath !== "string") throw new Error("Path is outside any open project.")
        guardPath(repoPath)
        return { repoPath, path }
    }
    // One click: nothing would be lost. No force flag exists on it.
    ipcMain.handle("git:worktreeRemoveMerged", async (_e, arg: unknown) => {
        const { repoPath, path } = unpack(arg)
        const res = await housekeeping.removeMergedWorktree(repoPath, path, liveCwds, remover)
        if (res.ok && typeof path === "string") worktreeSize.forgetSize(path)
        return res
    })
    // Confirmed: the worktree holds work. The dialog is shown HERE, from main,
    // naming what will be lost - consent a renderer cannot forge. Cancel is the
    // default button.
    // One dialog per worktree: a second request for a row whose dialog is
    // already open is refused rather than queued behind it.
    const confirmOpen = new Set<string>()
    ipcMain.handle("git:worktreeRemoveConfirmed", async (e, arg: unknown) => {
        const { repoPath, path } = unpack(arg)
        const key = typeof path === "string" ? normDir(path) : ""
        if (key && confirmOpen.has(key)) return { ok: false, error: "A confirmation for this worktree is already open." }
        if (key) confirmOpen.add(key)
        try {
            return await confirmedRemoval(e.sender, repoPath, path)
        } finally {
            if (key) confirmOpen.delete(key)
        }
    })
    const confirmedRemoval = async (sender: Electron.WebContents, repoPath: string, path: unknown) => {
        const win = BrowserWindow.fromWebContents(sender) ?? mainWindow
        const ask: housekeeping.AskRemove = async (q) => {
            const opts = {
                type: "warning" as const,
                title: "Remove worktree",
                message: `Remove the worktree "${q.branch}"?`,
                detail: `${q.path}\n\n${q.lines.join("\n")}`,
                buttons: ["Keep worktree", "Delete folder and its files"],
                defaultId: 0,
                cancelId: 0,
                noLink: true
            }
            const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
            return r.response === 1
        }
        // `liveCwds` as a getter: panes are read again after the dialog closes.
        const res = await housekeeping.removeConfirmedWorktree(repoPath, path, liveCwds, ask, remover)
        if (res.ok && typeof path === "string") worktreeSize.forgetSize(path)
        return res
    }
    // Files a card's tree has touched, for the Board's collision warning.
    ipcMain.handle("git:touchedFiles", (_e, cwd: string) => {
        guardRepo(cwd)
        return touched.touchedFiles(cwd)
    })

    // --- Git changes (diff review) ---
    ipcMain.handle("git:changes", (_e, cwd: string) => {
        guardRepo(cwd)
        return changes.listChanges(cwd)
    })
    ipcMain.handle("git:changeStats", (_e, cwd: string) => {
        guardRepo(cwd)
        return sharedChangeStats(cwd)
    })
    ipcMain.handle("git:fileDiff", (_e, { cwd, path, staged, untracked }) => {
        guardRepo(cwd)
        return changes.fileDiff(cwd, path, { staged: !!staged, untracked: !!untracked })
    })
    ipcMain.handle("git:stage", (_e, { cwd, path }) => {
        guardRepo(cwd)
        return changes.stageFile(cwd, path)
    })
    ipcMain.handle("git:unstage", (_e, { cwd, path }) => {
        guardRepo(cwd)
        return changes.unstageFile(cwd, path)
    })
    ipcMain.handle("git:discard", (_e, { cwd, path, untracked }) => {
        guardRepo(cwd)
        return changes.discardFile(cwd, path, !!untracked)
    })
    ipcMain.handle("git:commit", (_e, { cwd, message, stagedOnly }) => {
        guardRepo(cwd)
        return changes.commit(cwd, message, !!stagedOnly)
    })
    ipcMain.handle("git:fullDiff", (_e, cwd: string) => {
        guardRepo(cwd)
        return changes.fullDiff(cwd)
    })

    // --- Pull requests (push + Azure API / web fallback) ---
    ipcMain.handle("pr:remoteInfo", (_e, { cwd, target }) => {
        guardRepo(cwd)
        return pr.remoteInfo(cwd, target)
    })
    ipcMain.handle("pr:push", (_e, { cwd, branch }) => {
        guardRepo(cwd)
        return pr.pushBranch(cwd, branch)
    })
    ipcMain.handle("pr:createAzure", (_e, opts) => createAzurePr(opts))

    // --- Git Bash (audit2 TERMINAL-3) ---
    // Where Git for Windows' bash.exe is, found from PATH's git and the
    // installer's registry record, or null. The renderer greys the shell out
    // on null rather than offering a spawn that can only fail.
    ipcMain.handle("shell:gitBash", (e) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return null
        return detectGitBash()
    })
    // Whether a path typed into Settings is a usable bash.exe: null, or why not.
    // Read-only (one stat of a local drive path - never a UNC one), and the
    // answer is a fixed sentence, never file content. Main window only.
    ipcMain.handle("shell:checkGitBash", (e, p: unknown) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return "DevDeck couldn't check that path."
        return gitBashProblem(p)
    })

    // Font families Windows has registered, for the note under Settings'
    // terminal Font family. Names only, from reg.exe; "unknown" off Windows or
    // when the registry cannot be read. Main window only.
    ipcMain.handle("shell:fonts", (e) => {
        if (!mainWindow || e.sender !== mainWindow.webContents) return { state: "unknown", reason: "unreadable" }
        return installedFonts()
    })

    // --- Open a URL in the system browser ---
    ipcMain.handle("shell:open", (_e, url: string) => {
        if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    })

    // --- MCP (per-project .mcp.json) ---
    ipcMain.handle("mcp:list", (_e, projectPath: string) => {
        guardPath(projectPath)
        return readMcp(projectPath)
    })
    ipcMain.handle("mcp:save", (_e, { projectPath, servers }: { projectPath: string; servers: McpServer[] }) => {
        guardPath(projectPath)
        // The user pressed Save. A refusal here has to reach them - writing
        // nothing and reporting success is the failure this guard exists to stop.
        if (!writeMcp(projectPath, servers)) {
            throw new Error(
                ".mcp.json in this project could not be read, so it was not overwritten. " +
                    "Fix or move the file, then save again."
            )
        }
    })

    // --- Extend Agent (skills/agents catalog: fetch, install, list, remove) ---
    ipcMain.handle("extend:catalog", () => skills.catalog())
    ipcMain.handle("extend:preview", (_e, { repo, ref }: { repo: string; ref?: string }) => skills.preview(repo, ref))
    ipcMain.handle("extend:install", (_e, { repo, ref, item, scope, projectPath }: { repo: string; ref?: string; item: { kind: "skill" | "agent"; name: string; sourcePath: string }; scope: "global" | "project"; projectPath: string }) => {
        if (scope === "project") guardPath(projectPath)
        return skills.install(repo, ref, item, scope, projectPath)
    })
    // The only two path-taking handlers in this file that had no containment
    // call at all. An empty projectPath is the legitimate "no project open"
    // case, where only the global scope is in play.
    ipcMain.handle("extend:list", (_e, projectPath: string) => {
        if (projectPath) guardPath(projectPath)
        return skills.listInstalled(projectPath)
    })
    ipcMain.handle(
        "extend:remove",
        (
            _e,
            {
                item,
                projectPath
            }: {
                item: { kind: "skill" | "agent"; name: string; scope: "global" | "project"; path: string }
                projectPath: string
            }
        ) => {
            if (item.scope === "project") guardPath(projectPath)
            return skills.remove(item, projectPath)
        }
    )

    // `wcId` must name a <webview> hosted by the calling window. That is an
    // ADDRESSING check (it keeps one window from steering another's probe or
    // attaching the debugger to some other webContents), not the probe's
    // security boundary: that is browserProbe's own local-only rule.
    const ownWebview = (sender: Electron.WebContents, wcId: unknown): Electron.WebContents | null =>
        ownedGuest(sender, wcId, (id) => webContents.fromId(id))

    // --- Browser network capture (CDP on the webview's webContents) ---
    // Owner-checked in netHandlers (an addressing check, see ownWebview).
    const net = netHandlers((id) => webContents.fromId(id) ?? undefined, browserNet)
    ipcMain.handle("browser:netAttach", (e, id: unknown) => net.attach(e.sender, id))
    ipcMain.handle("browser:netGet", (e, id: unknown) => net.get(e.sender, id))
    ipcMain.handle("browser:netDetach", (e, id: unknown) => net.detach(e.sender, id))

    // --- Browser: comment mode's element picker (isolated world, see browserPicker.ts) ---
    // Owner-checked in pickHandlers (an addressing check); what stops a page
    // forging a pick is the isolated world and the isTrusted rule.
    const picker = pickHandlers((id) => webContents.fromId(id) ?? undefined)
    ipcMain.handle("browser:pick", (e, id: unknown) => picker.pick(e.sender, id))
    ipcMain.handle("browser:pickCancel", (e, id: unknown) => picker.cancel(e.sender, id))

    // --- Browser: wait for a local dev server to answer (§5.3) ---
    // A closed pane must not leave its probe running for the rest of 10 minutes.
    // One listener per webview, however many waits it starts.
    const waitWatched = new Set<number>()
    ipcMain.handle("browser:waitStart", (e, wcId: unknown, url: unknown): browserProbe.StartWaitResult => {
        const wc = ownWebview(e.sender, wcId)
        if (!wc) return { ok: false, reason: "bad-url" }
        const id = wc.id
        if (!waitWatched.has(id)) {
            waitWatched.add(id)
            wc.once("destroyed", () => {
                waitWatched.delete(id)
                browserProbe.stopWait(id)
            })
        }
        const sender = e.sender
        return browserProbe.startWait(
            id,
            url as string,
            () => {
                if (!sender.isDestroyed()) sender.send("browser:waitUp", id)
            },
            {
                onEnd: (reason) => {
                    if (!sender.isDestroyed()) sender.send("browser:waitEnd", id, reason)
                }
            }
        )
    })
    ipcMain.handle("browser:waitStop", (e, wcId: unknown) => {
        const wc = ownWebview(e.sender, wcId)
        if (wc) browserProbe.stopWait(wc.id)
    })
    // --- Browser: the project's dev-server command (§5.4); path from main's registry ---
    ipcMain.handle("browser:devCommand", (_e, projectId: unknown) =>
        typeof projectId === "string" ? readDevCommand(projectId) : null
    )

    // Confine an upload's target dir to an open project (else fall back to temp),
    // and bound the payload — defense-in-depth for these write handlers.
    const MAX_UPLOAD = 25 * 1024 * 1024
    const uploadBase = (projectPath: unknown): string =>
        typeof projectPath === "string" && inProject(projectPath) ? projectPath : app.getPath("temp")

    // --- Browser: save a captured screenshot (data URL) into a project ---
    ipcMain.handle("browser:saveShot", (_e, { projectPath, dataUrl }) => {
        try {
            if (String(dataUrl).length > MAX_UPLOAD) return ""
            const dir = join(uploadBase(projectPath), ".devdeck", "uploads")
            mkdirSync(dir, { recursive: true })
            const file = join(dir, "shot-" + Date.now() + ".png")
            const b64 = String(dataUrl).replace(/^data:image\/png;base64,/, "")
            atomicWrite(file, Buffer.from(b64, "base64"))
            return file
        } catch {
            return ""
        }
    })
    // Save an image dropped/pasted into the composer into the project's uploads
    // dir (preserving its type), so its path can be @-mentioned to an agent.
    ipcMain.handle("fs:saveUpload", (_e, { projectPath, name, dataUrl }) => {
        try {
            if (String(dataUrl).length > MAX_UPLOAD) return ""
            const dir = join(uploadBase(projectPath), ".devdeck", "uploads")
            mkdirSync(dir, { recursive: true })
            const m = /^data:([^;]+);base64,(.*)$/s.exec(String(dataUrl))
            if (!m) return ""
            const extFromName = /\.[A-Za-z0-9]+$/.exec(String(name || ""))?.[0]
            const extFromMime = "." + (m[1].split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "")
            const stem =
                String(name || "image")
                    .replace(/\.[^.]*$/, "")
                    .replace(/[^\w.-]/g, "_")
                    .slice(0, 40) || "image"
            const file = join(dir, Date.now() + "-" + stem + (extFromName || extFromMime))
            atomicWrite(file, Buffer.from(m[2], "base64"))
            return file
        } catch {
            return ""
        }
    })

    // --- Environment (what spawned terminals inherit) ---
    // Report which of the requested env vars are set, so the UI can warn that an
    // agent CLI would bill pay-as-you-go API usage instead of a subscription.
    ipcMain.handle("env:check", (_e, names: string[]) => {
        const out: Record<string, boolean> = {}
        for (const n of names) out[n] = !!process.env[n]
        return out
    })
    ipcMain.handle("fs:read", (_e, path: string) => {
        guardPath(path)
        return files.readFileText(path)
    })
    // Read an image file as a data URL (for the editor's image-preview tabs).
    const IMG_MIME: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        bmp: "image/bmp",
        svg: "image/svg+xml",
        ico: "image/x-icon",
        avif: "image/avif"
    }
    ipcMain.handle("fs:readDataUrl", (_e, path: string) => {
        guardPath(path)
        const buf = readFileSync(path)
        if (buf.length > 25 * 1024 * 1024) throw new Error("Image too large to preview (>25 MB).")
        const ext = path.split(".").pop()?.toLowerCase() ?? ""
        const mime = IMG_MIME[ext] ?? "application/octet-stream"
        return `data:${mime};base64,${buf.toString("base64")}`
    })
    // `baseMtimeMs` is the version the caller read; 0 means create-or-force.
    // Without it the editor wrote a stale in-memory string over whatever an
    // agent had since written to the same file.
    ipcMain.handle("fs:write", (_e, { path, content, baseMtimeMs }) => {
        guardPath(path)
        return files.writeFileText(path, content, baseMtimeMs ?? 0)
    })

    // "Save As" export: the user picks the destination via the OS dialog (so no
    // path confinement is needed - the location is user-chosen), then we write it.
    ipcMain.handle(
        "dialog:saveFile",
        async (
            _e,
            {
                defaultName,
                content,
                filters
            }: { defaultName: string; content: string; filters?: { name: string; extensions: string[] }[] }
        ) => {
            const res = await dialog.showSaveDialog(mainWindow!, {
                title: "Export",
                defaultPath: defaultName,
                filters: filters ?? [{ name: "All files", extensions: ["*"] }]
            })
            if (res.canceled || !res.filePath) return ""
            // The user chose this path in a Save dialog: a half-written export is
            // worse here than anywhere, because they will not look at it again.
            atomicWrite(res.filePath, content)
            return res.filePath
        }
    )
}

/**
 * One DevDeck per machine.
 *
 * Every store in this app is `load(); mutate; save()` from the main process, so
 * a second launch is a second writer to all of them - two instances interleave
 * reads and writes and the loser's changes vanish, silently. The unique temp
 * name in atomicWrite stops them renaming over each other mid-write; this stops
 * them existing at the same time.
 *
 * A second launch raises the window you already have, which is also what
 * double-clicking the icon should do. If two instances are ever wanted
 * deliberately, this is the one line to remove.
 */
if (!app.requestSingleInstanceLock()) {
    app.quit()
} else {
    app.on("second-instance", () => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
    })
}

app.whenReady().then(() => {
    // Off Windows this is the OS scheme itself (themeSource stays "system");
    // on Windows it is at worst an extra prompt to re-read the registry.
    nativeTheme.on("updated", () => void osScheme?.poke())
    // Before any window or notification exists: Windows attributes a toast to
    // an installed shortcut carrying this id, so it has to be set for a
    // notification to be shown at all (notify.ts).
    notify.applyAppUserModelId()
    // Once per launch: trims raw lines past 7 days into the daily roll-up.
    try {
        usageLog.rollUp()
    } catch {
        // A damaged usage file must not stop the app starting.
    }
    // Screenshots pasted in an earlier session (main/clipboardRead.ts) should
    // not wait for the next image paste to age out. Never throws.
    prunePastedImages()
    registerIpc()
    applyNavigationGuards()
    applySecurity()
    // A `devtunnel host` left by a crashed run keeps forwarding the phone's
    // traffic here even when remote access is now off. stop() reaps it.
    tunnel.stop()
    // Before the window, so the bar is in the first painted frame rather than
    // appearing under the user a moment later and shifting the layout.
    buildAppMenu()
    createWindow()
    // Fire-and-forget, before the renderer has finished booting: the one login
    // shell this process ever spawns for its PATH takes ~150-600ms, and starting
    // it here means the first probe request finds the answer already cached
    // instead of waiting on a spawn while the launcher paints.
    shellpath.warmShellEnv()
    // A renderer that died cannot report its own death, so main records it.
    // This is the failure no error boundary can catch — a crashed or OOM-killed
    // renderer leaves the window blank with nothing anywhere to say why — and it
    // is the reason the sink accepts a `main` origin at all.
    app.on("render-process-gone", (_e, _wc, details) => {
        crashSink.recordMainError(
            "render-process-gone",
            new Error(`renderer ${details.reason}${details.exitCode ? ` (exit ${details.exitCode})` : ""}`)
        )
    })
    app.on("child-process-gone", (_e, details) => {
        // Only abnormal ends. A utility process exiting cleanly at shutdown is
        // not evidence of anything and would fill the log with noise.
        if (details.reason === "clean-exit") return
        crashSink.recordMainError(
            "child-process-gone",
            new Error(`${details.type} ${details.reason}${details.exitCode ? ` (exit ${details.exitCode})` : ""}`)
        )
    })
    updater.initUpdater(() => mainWindow)
    // Best-effort check shortly after launch; failures (e.g. private repo) are
    // reported to the renderer but never block startup.
    setTimeout(() => void updater.check(), 4000)
    // Arms the daily Ideas run (3 minutes after launch, only when enabled and
    // the last run finished more than 20 hours ago).
    ideas.scheduleAuto()
    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
})

/**
 * Everything that must happen before the process goes, exactly once.
 *
 * This used to live only in `window-all-closed`, which is one of several ways
 * DevDeck stops: an `app.quit()` from the updater, an OS shutdown, a quit from
 * anywhere that is not the last window closing, all skipped it - leaving pty
 * trees alive and the WS server bound.
 */
function teardown(): void {
    if (tornDown) return
    tornDown = true
    // First: a waiting update must not install mid-quit off a late poll tick
    // or a trailing Stop, once killAll below leaves no agent "busy". Silent,
    // and permanent. If an update is downloaded, `autoInstallOnAppQuit` still
    // installs it on this quit, which is the quit the user chose.
    installGate.halt()
    // Counts that moved in memory but were held back by the repeat-write
    // throttle. A loop still spinning when the user quits is exactly the case
    // where the last state is the one worth having next session.
    crashSink.flushSink()
    // In teardown rather than only before-quit, so every way out kills an Ideas
    // run's claude processes. Synchronously: the process exits right after this,
    // and runAgent's async taskkill would lose that race.
    ideas.cancelRun({ sync: true })
    boardActivity.stopAll()
    browserProbe.stopAllWaits()
    // Before the ptys go, and synchronously: the newest held snapshots are the
    // ones worth having next session. Logged so the cost stays visible.
    try {
        const sb = scrollback.flushSync()
        if (sb.files) console.log(`[scrollback] quit flush: ${sb.files} files, ${sb.bytes} bytes, ${sb.ms.toFixed(1)} ms`)
    } catch (err) {
        console.error("[scrollback] quit flush failed:", err)
    }
    ptyMgr.killAll()
    tunnel.stop()
    server.stop()
    void mcpserver.stop()
}

app.on("before-quit", () => {
    // The close handler asks the question; this one never does. A quit already
    // under way has been decided, and a second dialog here would ask it twice.
    quitDecided = true
    teardown()
})

app.on("window-all-closed", () => {
    teardown()
    if (process.platform !== "darwin") app.quit()
})
