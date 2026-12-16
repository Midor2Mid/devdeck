import { describe, it, expect, vi } from "vitest"

vi.mock("electron", () => ({}))

import type { Session, WebPreferences } from "electron"
import { configureBrowserSession, guardWebviewAttach, hardenWebviewPreferences } from "../src/main/browserSession"
import type { WebviewAttachPrefs } from "../src/main/browserSession"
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

    it("turns back on every security switch a hostile renderer can turn off", () => {
        const prefs: WebviewAttachPrefs = {
            webSecurity: false,
            allowRunningInsecureContent: true,
            experimentalFeatures: true,
            webviewTag: true,
            enableBlinkFeatures: "CSSPseudoHas,FileSystemAccess",
            disablePopups: false
        }
        hardenWebviewPreferences(prefs)
        expect(prefs.webSecurity).toBe(true)
        expect(prefs.allowRunningInsecureContent).toBe(false)
        expect(prefs.experimentalFeatures).toBe(false)
        expect(prefs.webviewTag).toBe(false)
        expect("enableBlinkFeatures" in prefs).toBe(false)
        expect(prefs.disablePopups).toBe(true)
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

describe("guardWebviewAttach", () => {
    it("refuses a non-web src and leaves the prefs untouched", () => {
        for (const src of ["file:///C:/Windows/win.ini", "data:text/html,hi", "chrome://gpu", "javascript:alert(1)"]) {
            const prefs: WebviewAttachPrefs = { partition: "persist:evil", preload: "C:\\evil.js", webSecurity: false }
            const params: Record<string, string> = { src, allowpopups: "true" }
            expect(guardWebviewAttach(prefs, params)).toBe(false)
            expect(prefs.partition).toBe("persist:evil")
            expect(prefs.webSecurity).toBe(false)
        }
    })

    it("allows a web or empty src, hardens the prefs and drops allowpopups", () => {
        for (const src of ["http://localhost:3000/", "https://example.com/", "about:blank", ""]) {
            const prefs: WebviewAttachPrefs = { partition: "", preload: "C:\\evil.js", webSecurity: false, disablePopups: false }
            const params: Record<string, string> = { src, allowpopups: "true" }
            expect(guardWebviewAttach(prefs, params)).toBe(true)
            expect(prefs.partition).toBe(BROWSER_PARTITION)
            expect("preload" in prefs).toBe(false)
            expect(prefs.webSecurity).toBe(true)
            expect(prefs.disablePopups).toBe(true)
            expect("allowpopups" in params).toBe(false)
        }
    })
})
