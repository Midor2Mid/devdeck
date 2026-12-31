import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/**
 * The application menu's two silent-failure invariants, pinned in source.
 *
 * Neither is reachable by a unit test: `main/index.ts` is 1300 lines of
 * side-effectful module wiring that nothing imports, and a native menu bar
 * lives outside the page, so the DevTools Protocol cannot see or click it. What
 * IS available is the pattern tests/signalSites.test.ts established - read the
 * file's executable text and pin the decision - and both decisions here fail
 * silently, which is exactly the case that pattern exists for:
 *
 *   - `autoHideMenuBar` is `true`: the menu is hidden until Alt. The owner
 *     reversed the earlier visible-bar decision (audit2 NEWUSER-16) because a
 *     Win32 menu bar cannot be themed. The decision is pinned so it is not
 *     flipped back by accident, and the shortcuts list must keep saying that
 *     Alt shows the menu - otherwise nothing on screen would.
 *   - a `sendChord` item that forgets `registerAccelerator: false` lets Electron
 *     register the chord as well as the renderer, so Ctrl+O fires the menu item
 *     AND App.tsx's handler - two folder dialogs, one keystroke. A double-fire
 *     is invisible to every suite in this repo.
 *
 * Deliberately crude, like the file it borrows from: a scan, not a parser.
 */

const MAIN = fileURLToPath(new URL("../src/main/index.ts", import.meta.url))

/**
 * The file's executable text: line and block comments blanked, newlines kept.
 *
 * Commenting a line out is the cheapest way to revert either invariant, and a
 * scan a `//` can satisfy reports a confidence it does not have - this file's
 * own prose names both settings, so an unstripped scan would pass on the
 * documentation alone.
 */
function stripComments(text: string): string {
    let inBlock = false
    return text
        .split("\n")
        .map((raw) => {
            let l = raw
            if (inBlock) {
                const end = l.indexOf("*/")
                if (end === -1) return ""
                l = " ".repeat(end + 2) + l.slice(end + 2)
                inBlock = false
            }
            for (;;) {
                const open = l.indexOf("/*")
                if (open === -1) break
                const end = l.indexOf("*/", open + 2)
                if (end === -1) {
                    inBlock = true
                    l = l.slice(0, open)
                    break
                }
                l = l.slice(0, open) + " ".repeat(end + 2 - open) + l.slice(end + 2)
            }
            const line = l.indexOf("//")
            return line === -1 ? l : l.slice(0, line)
        })
        .join("\n")
}

const code = stripComments(readFileSync(MAIN, "utf8"))
const count = (needle: string): number => code.split(needle).length - 1

describe("the application menu", () => {
    it("is installed at all", () => {
        // Before this, the only occurrence of the string `Menu` in the file was
        // `autoHideMenuBar`, and Electron installed its own default menu.
        expect(code).toContain('import { app, BrowserWindow, ipcMain, dialog, shell, session, clipboard, Menu } from "electron"')
        expect(code).toContain("Menu.setApplicationMenu(")
        expect(code).toContain("buildAppMenu()")
    })

    it("hides the menu bar until Alt, and says so where a new user looks", () => {
        expect(code).toContain("autoHideMenuBar: true")
        expect(code).not.toContain("autoHideMenuBar: false")
        const shortcuts = readFileSync(fileURLToPath(new URL("../src/renderer/src/shortcuts.ts", import.meta.url)), "utf8")
        expect(shortcuts).toMatch(/\["Alt", "Show the menu bar/)
    })

    it("never lets Electron register a chord the renderer owns", () => {
        // One `registerAccelerator: false` per injected-chord item. If the two
        // counts drift, some item is about to fire twice.
        const injected = count("click: () => sendChord(")
        expect(injected, "sendChord is how the menu reaches the renderer").toBeGreaterThan(2)
        // The View menu's zoom items too: the renderer owns Ctrl+= / - / 0
        // (in Terminal they size the terminal's text), so a registered
        // accelerator would zoom the interface on the same press.
        const zoom = count("click: () => void stepZoom(")
        expect(zoom, "View > Zoom In / Out / Actual Size").toBe(3)
        // File > Find Anything opens the palette by command (a replayed Ctrl+K
        // reached a focused terminal's shell); its label is display-only too.
        const palette = count('click: () => sendMenuCommand({ command: "palette:open" })')
        expect(palette, "File > Find Anything").toBe(1)
        expect(count("registerAccelerator: false")).toBe(injected + zoom + palette)
    })

    it("names each chord from the one source the pill and the palette read", () => {
        // A literal accelerator on these items is how View > Zoom In kept
        // saying Ctrl+= in the Terminal view, where Ctrl+= sizes the text.
        expect(count('toAccelerator(chordFor("palette", menuChordCtx))')).toBe(1)
        for (const a of ["zoomIn", "zoomOut", "zoomReset"]) {
            expect(count(`toAccelerator(chordFor("${a}", menuChordCtx))`), a).toBe(1)
        }
        expect(code).toContain("ipcMain.on(\"menu:setContext\"")
    })

    it("offers Ctrl+O, which was the failing case", () => {
        expect(code).toContain('accelerator: "CmdOrCtrl+O"')
        expect(code).toContain('label: "&Open Folder..."')
    })
})
