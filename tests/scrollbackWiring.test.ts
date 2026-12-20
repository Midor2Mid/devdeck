import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/**
 * index.ts is side effects nothing imports, so the scrollback IPC guards are
 * pinned in source (as tests/browserMainWiring.test.ts does). Comments are
 * stripped so prose cannot satisfy a pin.
 */
function code(rel: string): string {
    const text = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")
    return text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((l) => {
            const i = l.indexOf("//")
            return i === -1 ? l : l.slice(0, i)
        })
        .join("\n")
}

const MAIN = code("../src/main/index.ts")
const PTY = code("../src/main/pty.ts")

function handler(channel: string): string {
    const at = MAIN.indexOf(`ipcMain.handle("${channel}"`)
    expect(at, channel).toBeGreaterThan(-1)
    // Up to the next registration.
    const next = MAIN.indexOf("ipcMain.", at + 10)
    return MAIN.slice(at, next === -1 ? undefined : next)
}

describe("scrollback IPC", () => {
    it.each(["scrollback:source", "scrollback:save", "scrollback:read", "scrollback:prune", "scrollback:clear"])(
        "%s answers the main window only",
        (ch) => {
            expect(handler(ch)).toContain("e.sender !== mainWindow.webContents")
        }
    )

    it("validates the pane id before touching a session or a file", () => {
        for (const ch of ["scrollback:source", "scrollback:save", "scrollback:read"]) {
            expect(handler(ch)).toContain("isScrollbackId(id)")
        }
    })

    it("accepts a snapshot or reads a source only for a live plain shell", () => {
        expect(handler("scrollback:save")).toContain("ptyMgr.isShellSession(id)")
        expect(handler("scrollback:source")).toContain("ptyMgr.isShellSession(id)")
    })

    it("never restores into a pane that already has a session this run", () => {
        expect(handler("scrollback:read")).toContain("ptyMgr.hasSession(id)")
    })

    it("forgets a pane's output when its pty is killed for good", () => {
        const at = MAIN.indexOf('ipcMain.on("pty:kill"')
        const body = MAIN.slice(at, MAIN.indexOf("ipcMain.", at + 10))
        expect(body).toContain("scrollback.remove(id)")
    })

    it("flushes held snapshots at teardown, before the ptys are killed", () => {
        const td = MAIN.slice(MAIN.indexOf("function teardown()"))
        const flush = td.indexOf("scrollback.flushSync()")
        const kill = td.indexOf("ptyMgr.killAll()")
        expect(flush).toBeGreaterThan(-1)
        expect(flush).toBeLessThan(kill)
    })

    it("inherits the cursor only when asked explicitly, never for an agent, only on Windows", () => {
        expect(PTY).toMatch(/opts\.inheritCursor === true && !opts\.agentId && process\.platform === "win32"/)
    })
})
