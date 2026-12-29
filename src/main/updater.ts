import { app, type BrowserWindow } from "electron"
import type { AppUpdater } from "electron-updater"

// Auto-update via electron-updater + the GitHub release feed (configured in
// package.json build.publish). autoDownload is off: we surface an available
// update to the renderer and let the user choose to download, then install.
//
// Fetching the release feed needs the releases to be publicly readable - on a
// private repo the check fails (no embedded token, by design) and is reported
// as an error. The flow starts working the day the releases become public.

type Send = (channel: string, payload?: unknown) => void

// electron-updater is loaded on first use, not at launch: its require costs
// ~62 ms of main-process startup (perf-2026-12-31.md), and the first check
// runs 4 s after the window is up.
let loaded: AppUpdater | undefined
let send: Send = () => undefined

let loading: Promise<AppUpdater> | undefined

// One load, however many callers race it: the 4 s auto-check and a click on
// "Check for updates" can both arrive while the import is in flight, and two
// wire() calls would send every update:status twice for the whole session.
function autoUpdater(): Promise<AppUpdater> {
    loading ??= (async () => {
        // A CommonJS package whose `autoUpdater` is a getter: Node's import()
        // namespace does not carry it (cjs-module-lexer cannot see getters), so
        // it is read off `default`, which is the module's real exports object.
        const m = (await import("electron-updater")) as unknown as { autoUpdater?: AppUpdater; default?: { autoUpdater: AppUpdater } }
        const u = m.default?.autoUpdater ?? m.autoUpdater
        if (!u) throw new Error("electron-updater did not load")
        wire(u)
        loaded = u
        return u
    })()
    // A failed load is not cached: the next call tries again.
    loading.catch(() => (loading = undefined))
    return loading
}

// The version last downloaded, so a cancelled "install when agents are done"
// can put the renderer back to "ready" with the right version on it.
let readyVersion: string | undefined

function wire(autoUpdater: AppUpdater): void {
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on("checking-for-update", () => send("update:status", { state: "checking" }))
    autoUpdater.on("update-available", (info) =>
        send("update:status", { state: "available", version: info.version })
    )
    autoUpdater.on("update-not-available", () => send("update:status", { state: "current" }))
    autoUpdater.on("error", (err) =>
        send("update:status", { state: "error", error: String(err?.message ?? err) })
    )
    autoUpdater.on("download-progress", (p) =>
        send("update:status", { state: "downloading", percent: Math.round(p.percent) })
    )
    autoUpdater.on("update-downloaded", (info) => {
        readyVersion = info.version
        send("update:status", { state: "ready", version: info.version })
    })
}

export function initUpdater(getWindow: () => BrowserWindow | null): void {
    send = (channel, payload) => {
        const w = getWindow()
        if (w && !w.isDestroyed()) w.webContents.send(channel, payload)
    }
}

export async function check(): Promise<{ ok: boolean; error?: string }> {
    if (!app.isPackaged) {
        return { ok: false, error: "Updates only work in the installed app." }
    }
    try {
        await (await autoUpdater()).checkForUpdates()
        return { ok: true }
    } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) }
    }
}

export async function download(): Promise<{ ok: boolean; error?: string }> {
    try {
        await (await autoUpdater()).downloadUpdate()
        return { ok: true }
    } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) }
    }
}

/** The downloaded update's version, if one is ready. */
export function downloadedVersion(): string | undefined {
    return readyVersion
}

/**
 * Quit and run the installer. **Asks nothing**: `quitAndInstall` spawns the
 * installer and then quits through `before-quit`, which latches `quitDecided`
 * before any window's close handler runs, so the "agents still running" prompt
 * never sees this path. Every interactive caller goes through
 * `installFlow` (via index.ts), which asks first; this is only the act.
 */
export function install(): void {
    // Only reachable once an update downloaded, which loaded the module.
    loaded?.quitAndInstall()
}
