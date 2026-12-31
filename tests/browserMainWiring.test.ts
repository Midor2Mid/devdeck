import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import type { WebContents } from "electron"

vi.mock("electron", () => ({}))

import { netHandlers, ownWebview } from "../src/main/browserSession"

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
    it("the net IPC handlers are the owner-checked factory", () => {
        expect(MAIN).toMatch(/ipcMain\.handle\("browser:netGet", \(e, id: unknown\) => net\.get\(e\.sender, id\)\)/)
        expect(MAIN).toMatch(/ipcMain\.handle\("browser:netAttach", \(e, id: unknown\) => net\.attach\(e\.sender, id\)\)/)
        expect(MAIN).toMatch(/ipcMain\.handle\("browser:netDetach", \(e, id: unknown\) => net\.detach\(e\.sender, id\)\)/)
    })

    it("the pick IPC handlers are the owner-checked factory", () => {
        expect(MAIN).toMatch(/ipcMain\.handle\("browser:pick", \(e, id: unknown\) => picker\.pick\(e\.sender, id\)\)/)
        expect(MAIN).toMatch(/ipcMain\.handle\("browser:pickCancel", \(e, id: unknown\) => picker\.cancel\(e\.sender, id\)\)/)
    })

    it("nothing in the renderer runs script in the page's main world any more", () => {
        const HOOK = code("../src/renderer/src/components/useBrowserWebview.ts")
        const COMMENTS = code("../src/renderer/src/components/BrowserComments.tsx")
        expect(HOOK).not.toMatch(/executeJavaScript\(/)
        expect(COMMENTS).not.toMatch(/executeJavaScript\(/)
        expect(HOOK).not.toMatch(/DDCOMMENT|__ddInit/)
    })

    it("a project switch ends comment mode instead of leaving it on with no picker (N3)", () => {
        const COMMENTS = code("../src/renderer/src/components/BrowserComments.tsx")
        const effect = COMMENTS.match(/const shownFor = useRef\(projectId\)[\s\S]*?\}, \[projectId\]\)/)?.[0] ?? ""
        expect(effect).toMatch(/showPending\(null\)/)
        expect(effect).toMatch(/setNote\(""\)/)
        expect(effect).toMatch(/if \(modeRef\.current\) setMode\(false\)/)
    })

    it("the agent's feedback is composed only by main, from checked input, into a file", () => {
        const COMMENTS = code("../src/renderer/src/components/BrowserComments.tsx")
        // The renderer sends the structured input, bound to the named session,
        // through the gated path - never text, and never the ungated sendToAgent.
        expect(COMMENTS).not.toMatch(/composeFeedback\(/)
        expect(COMMENTS).not.toMatch(/sendToAgent\(/)
        expect(COMMENTS.match(/sendToTerm\(/g)?.length).toBe(1)
        expect(COMMENTS).toMatch(/sendToTerm\(termId, input\)/)
        const STORE = code("../src/renderer/src/store.ts")
        expect(STORE).toMatch(/window\.api\.pty\.sendFeedbackToAgent\(/)
        // Main composes with redaction and writes the file it names.
        expect(MAIN).toMatch(/compose: \(fb\) => composeFeedback\(fb, \{ redactLine: \(l\) => redact\(l\) \}\)/)
        expect(MAIN).toMatch(/writeFeedbackFile\(root, body\)/)
    })

    it("the about:blank backstop drains its promise", () => {
        expect(MAIN).toMatch(/contents\.loadURL\("about:blank"\)\.catch\(/)
    })

    it("the lookup timeout does not hold the process open", () => {
        expect(PROBE).toMatch(/timer\s*=\s*setTimeout\([\s\S]*?LOOKUP_TIMEOUT_MS\)[\s\S]{0,80}\.unref\(\)|timer\.unref\(\)|\)\.unref\?\.\(\)/)
    })
})

describe("netHandlers", () => {
    const mine = { id: 1 }
    const guest = (id: number, host: number, type = "webview"): WebContents =>
        ({ id, getType: () => type, hostWebContents: { id: host } }) as unknown as WebContents
    const table: Record<number, WebContents> = { 5: guest(5, 1), 6: guest(6, 2), 7: guest(7, 1, "window") }
    const setup = () => {
        const calls: string[] = []
        const net = {
            attach: (id: number) => void calls.push(`attach ${id}`),
            getRecent: (id: number) => (calls.push(`get ${id}`), [{ id }]),
            detach: (id: number) => void calls.push(`detach ${id}`)
        }
        return { calls, h: netHandlers((id) => table[id], net) }
    }

    it("acts on the sender's own webview", () => {
        const { calls, h } = setup()
        h.attach(mine, 5)
        expect(h.get(mine, 5)).toEqual([{ id: 5 }])
        h.detach(mine, 5)
        expect(calls).toEqual(["attach 5", "get 5", "detach 5"])
    })

    it.each([[6], [7], [99], ["5"], [5.5], [undefined]])("a non-owned id (%s) returns [] and touches nothing", (id) => {
        const { calls, h } = setup()
        h.attach(mine, id)
        expect(h.get(mine, id)).toEqual([])
        h.detach(mine, id)
        expect(calls).toEqual([])
    })
})
