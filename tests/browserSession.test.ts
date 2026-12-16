import { describe, it, expect, vi } from "vitest"

vi.mock("electron", () => ({}))

import type { Session, WebPreferences } from "electron"
import { configureBrowserSession, hardenWebviewPreferences } from "../src/main/browserSession"
import { BROWSER_PARTITION } from "../src/shared/browserSession"

describe("hardenWebviewPreferences", () => {
    it("forces the browser partition and strips every preload", () => {
        const prefs: WebPreferences & { preloadURL?: string } = {
            partition: "",
            preload: "C:\\evil\\preload.js",
            preloadURL: "file:///C:/evil/preload.js",
            nodeIntegration: true,
            nodeIntegrationInSubFrames: true,
            contextIsolation: false,
            sandbox: false
        }
        hardenWebviewPreferences(prefs)
        expect(prefs.partition).toBe(BROWSER_PARTITION)
        expect("preload" in prefs).toBe(false)
        expect("preloadURL" in prefs).toBe(false)
        expect(prefs.nodeIntegration).toBe(false)
        expect(prefs.nodeIntegrationInSubFrames).toBe(false)
        expect(prefs.contextIsolation).toBe(true)
        expect(prefs.sandbox).toBe(true)
    })

    it("overrides a renderer-chosen partition, including the default session's", () => {
        for (const partition of ["persist:other", "", undefined]) {
            const prefs: WebPreferences = { partition }
            hardenWebviewPreferences(prefs)
            expect(prefs.partition).toBe(BROWSER_PARTITION)
        }
    })

    it("is a persistent partition, so the browser keeps its logins", () => {
        expect(BROWSER_PARTITION.startsWith("persist:")).toBe(true)
    })
})

describe("configureBrowserSession", () => {
    function fakeSession() {
        const calls = {
            request: undefined as undefined | ((wc: unknown, perm: string, cb: (ok: boolean) => void) => void),
            check: undefined as undefined | ((...a: unknown[]) => boolean),
            handled: new Map<string, (req: unknown) => Response>()
        }
        const ses = {
            setPermissionRequestHandler: (fn: typeof calls.request) => { calls.request = fn },
            setPermissionCheckHandler: (fn: typeof calls.check) => { calls.check = fn },
            protocol: { handle: (scheme: string, fn: (req: unknown) => Response) => { calls.handled.set(scheme, fn) } }
        }
        return { ses: ses as unknown as Session, calls }
    }

    it("denies every permission request and check", () => {
        const { ses, calls } = fakeSession()
        configureBrowserSession(ses)
        for (const perm of ["geolocation", "notifications", "media", "clipboard-read"]) {
            let granted: boolean | undefined
            calls.request!(null, perm, (ok) => { granted = ok })
            expect(granted).toBe(false)
            expect(calls.check!(null, perm, "http://localhost:3000", {})).toBe(false)
        }
    })

    it("answers every file: request with 403 and an empty body", async () => {
        const { ses, calls } = fakeSession()
        configureBrowserSession(ses)
        const handler = calls.handled.get("file")
        expect(handler).toBeDefined()
        const res = handler!({ url: "file:///C:/Windows/win.ini" })
        expect(res.status).toBe(403)
        expect(await res.text()).toBe("")
        expect([...calls.handled.keys()]).toEqual(["file"])
    })
})
