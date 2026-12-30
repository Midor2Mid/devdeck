import { app, type BrowserWindow, type Rectangle } from "electron"
import { join } from "path"
import { readFileSync } from "fs"
import { atomicWrite } from "./atomic"
import { clampZoom } from "./zoom"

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

/**
 * The record written to window.json. `zoom` is the factor main APPLIED (its
 * module state), never `webContents.getZoomFactor()`: a close before the page's
 * did-finish-load reads 1 there, and saving that silently forgot the user's
 * zoom on the next launch. Pure.
 */
export function windowStateFor(
    win: { maximized: boolean; normal: Rectangle; bounds: Rectangle },
    zoom: number
): WindowState {
    const rect = win.maximized ? win.normal : win.bounds
    return { ...rect, maximized: win.maximized, zoom: clampZoom(zoom) }
}

/** Save bounds, maximized state and the interface zoom (`zoom`, main's applied factor). */
export function saveWindowState(win: BrowserWindow, zoom: number): void {
    try {
        const state = windowStateFor(
            { maximized: win.isMaximized(), normal: win.getNormalBounds(), bounds: win.getBounds() },
            zoom
        )
        atomicWrite(file(), JSON.stringify(state))
    } catch {
        /* ignore */
    }
}
