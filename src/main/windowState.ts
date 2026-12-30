import { app, type BrowserWindow, type Rectangle } from "electron"
import { join } from "path"
import { readFileSync } from "fs"
import { atomicWrite } from "./atomic"

interface WindowState extends Partial<Rectangle> {
    maximized?: boolean
    /** The interface zoom factor (View menu); read through `clampZoom`. */
    zoom?: number
}

function file(): string {
    return join(app.getPath("userData"), "window.json")
}

export function loadWindowState(): WindowState {
    try {
        return JSON.parse(readFileSync(file(), "utf8")) as WindowState
    } catch {
        return {}
    }
}

/** Save bounds, maximized state and the interface zoom; call on window close. */
export function saveWindowState(win: BrowserWindow): void {
    try {
        const state: WindowState = win.isMaximized()
            ? { ...win.getNormalBounds(), maximized: true }
            : { ...win.getBounds(), maximized: false }
        state.zoom = win.webContents.getZoomFactor()
        atomicWrite(file(), JSON.stringify(state))
    } catch {
        /* ignore */
    }
}
