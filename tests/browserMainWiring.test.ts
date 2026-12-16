import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

vi.mock("electron", () => ({}))

import { ownWebview } from "../src/main/browserSession"

/**
 * Browser-panel wiring in main that no unit can reach (index.ts is module
 * side effects nothing imports), pinned in source the way tests/appMenu.test.ts
 * does. Comments are stripped so prose cannot satisfy a pin.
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
const PROBE = code("../src/main/browserProbe.ts")

describe("ownWebview", () => {
    const host = { id: 1 }
    const guest = (type: string, hostId: number | undefined) => ({
        getType: () => type,
        hostWebContents: hostId === undefined ? undefined : { id: hostId }
    })
    const table: Record<number, ReturnType<typeof guest>> = {
        5: guest("webview", 1),
        6: guest("webview", 2),
        7: guest("window", undefined)
    }
    const fromId = (id: number) => table[id] as unknown as Electron.WebContents | undefined

    it("answers only a webview hosted by the sender", () => {
        const s = host as unknown as Electron.WebContents
        expect(ownWebview(s, 5, fromId)).toBe(table[5])
        expect(ownWebview(s, 6, fromId)).toBeNull()
        expect(ownWebview(s, 7, fromId)).toBeNull()
        expect(ownWebview(s, 99, fromId)).toBeNull()
        expect(ownWebview(s, "5", fromId)).toBeNull()
        expect(ownWebview(s, 5.5, fromId)).toBeNull()
    })
})

describe("main wiring", () => {
    it("netAttach attaches the debugger only to the sender's own webview", () => {
        const start = MAIN.indexOf('ipcMain.handle("browser:netAttach"')
        expect(start, "netAttach handler").toBeGreaterThan(-1)
        const end = MAIN.indexOf("ipcMain.handle(", start + 1)
        expect(MAIN.slice(start, end)).toContain("ownWebview(")
    })

    it.each(["browser:netGet", "browser:netDetach"])("%s acts only on the sender's own webview", (ch) => {
        const start = MAIN.indexOf(`ipcMain.handle("${ch}"`)
        expect(start, ch).toBeGreaterThan(-1)
        const end = MAIN.indexOf("ipcMain.handle(", start + 1)
        expect(MAIN.slice(start, end)).toContain("ownWebview(")
    })

    it("the about:blank backstop drains its promise", () => {
        expect(MAIN).toMatch(/contents\.loadURL\("about:blank"\)\.catch\(/)
    })

    it("the lookup timeout does not hold the process open", () => {
        expect(PROBE).toMatch(/timer\s*=\s*setTimeout\([\s\S]*?LOOKUP_TIMEOUT_MS\)[\s\S]{0,80}\.unref\(\)|timer\.unref\(\)|\)\.unref\?\.\(\)/)
    })
})
