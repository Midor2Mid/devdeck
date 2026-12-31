import { describe, it, expect } from "vitest"
import {
    WAIT_ERROR_CODES,
    isWaitError,
    classifyLoadFailure,
    isPreviewLocal,
    securityIndicator,
    displayUrl,
    suggestionRows,
    waitTarget,
    waitCopy,
    errorLabel,
    devServerState,
    commandError,
    waitAfterFailure,
    retryOnShow,
    addressEscape,
    MAX_UP_FAILURES,
    addressView,
    connectingNote,
    overlayFocusTarget,
    startUrl,
    isBlankPage,
    withoutNoiseParams,
    START_URL
} from "../src/renderer/src/browserView"

describe("securityIndicator", () => {
    it("calls a local host Local whatever its scheme", () => {
        expect(securityIndicator("http://localhost:3000/")).toBe("local")
        expect(securityIndicator("https://myapp.test/")).toBe("local")
        expect(securityIndicator("http://192.168.1.20:8080/x")).toBe("local")
        // A single-label name counts only with a port, as in the address bar.
        expect(securityIndicator("http://myapp:8080/")).toBe("local")
    })

    it("separates https from plain http off the local network", () => {
        expect(securityIndicator("https://github.com/foo")).toBe("secure")
        expect(securityIndicator("http://example.com/")).toBe("insecure")
        expect(securityIndicator("http://intranet/")).toBe("insecure")
    })

    it("claims nothing for a blank or unparseable page", () => {
        expect(securityIndicator("about:blank")).toBeNull()
        expect(securityIndicator("")).toBeNull()
        expect(securityIndicator("not a url")).toBeNull()
    })
})

describe("isPreviewLocal", () => {
    it("matches the address bar's local rule, including a bare name with a port", () => {
        expect(isPreviewLocal("http://localhost:5173/")).toBe(true)
        expect(isPreviewLocal("http://myapp:8080/")).toBe(true)
        expect(isPreviewLocal("http://myapp/")).toBe(false)
        expect(isPreviewLocal("https://example.com/")).toBe(false)
        expect(isPreviewLocal("file:///C:/")).toBe(false)
    })
})

describe("isWaitError", () => {
    it.each([...WAIT_ERROR_CODES])("treats %i as nothing-answering", (code) => {
        expect(isWaitError(code)).toBe(true)
    })

    it("lists exactly the spec's codes", () => {
        expect([...WAIT_ERROR_CODES].sort()).toEqual([-7, -102, -105, -106, -109, -118, -324].sort())
    })

    it("is false for an aborted or failed load, and for other errors", () => {
        expect(isWaitError(-3)).toBe(false)
        expect(isWaitError(-2)).toBe(false)
        expect(isWaitError(-200)).toBe(false)
        expect(isWaitError(0)).toBe(false)
    })
})

describe("classifyLoadFailure", () => {
    it("waits on a local address that is not answering", () => {
        expect(classifyLoadFailure(-102, "http://localhost:5173/")).toBe("wait")
        expect(classifyLoadFailure(-105, "http://myapp.test/")).toBe("wait")
    })

    it("never shows an overlay for an aborted or blocked load", () => {
        // -3 is a navigation superseded by another, -2 is what a scheme the
        // guard refused reports: neither is a site being down.
        expect(classifyLoadFailure(-3, "http://localhost:5173/")).toBe("ignore")
        expect(classifyLoadFailure(-2, "file:///C:/")).toBe("ignore")
        expect(classifyLoadFailure(-3, "https://example.com/")).toBe("ignore")
    })

    it("shows the error overlay for a remote failure or a local non-waiting code", () => {
        expect(classifyLoadFailure(-105, "https://nosuch.example/")).toBe("error")
        expect(classifyLoadFailure(-102, "http://example.com/")).toBe("error")
        expect(classifyLoadFailure(-200, "https://localhost:8443/")).toBe("error")
    })
})

describe("displayUrl", () => {
    it("drops the scheme the indicator already states, and a bare origin's slash", () => {
        expect(displayUrl("http://localhost:3000/")).toBe("localhost:3000")
        expect(displayUrl("https://github.com/foo/bar")).toBe("github.com/foo/bar")
        expect(displayUrl("http://example.com/a?b=1")).toBe("example.com/a?b=1")
    })

    it("keeps https on a local page, where the indicator says Local and not the lock", () => {
        expect(displayUrl("https://localhost:8443/")).toBe("https://localhost:8443")
    })

    it("is empty for about:blank and leaves anything else as it is", () => {
        expect(displayUrl("about:blank")).toBe("")
        expect(displayUrl("")).toBe("")
        expect(displayUrl("data:text/html,hi")).toBe("data:text/html,hi")
    })
})

describe("suggestionRows", () => {
    const recents = [
        "https://docs.local-first.dev/guide",
        "https://github.com/localforage",
        "http://localhost:5173/",
        "https://example.com/local",
        "http://myapp.test:8080/login",
        "http://localhost:3000/dashboard"
    ]

    it("puts local addresses first, then prefix matches, then recency", () => {
        const urls = suggestionRows(recents, "local").map((r) => r.url)
        expect(urls).toEqual([
            "http://localhost:5173/",
            "http://localhost:3000/dashboard",
            "https://docs.local-first.dev/guide",
            "https://github.com/localforage",
            "https://example.com/local"
        ])
    })

    it("ranks a prefix match before a substring match of the same locality", () => {
        const urls = suggestionRows(["https://abc.com/git", "https://github.com/"], "git").map((r) => r.url)
        expect(urls).toEqual(["https://github.com/", "https://abc.com/git"])
    })

    it("keeps recency order among equals, and stops at 6", () => {
        const many = Array.from({ length: 10 }, (_, i) => `https://site${i}.com/`)
        const urls = suggestionRows(many, "site").map((r) => r.url)
        expect(urls).toEqual(many.slice(0, 6))
    })

    it("matches the typed text with or without its scheme, case-insensitively", () => {
        expect(suggestionRows(recents, "HTTP://LOCALHOST:3").map((r) => r.url)).toEqual([
            "http://localhost:3000/dashboard"
        ])
        expect(suggestionRows(recents, "   ")).toEqual([])
        expect(suggestionRows(recents, "nomatch")).toEqual([])
    })

    it("never suggests a search page", () => {
        const rows = suggestionRows(["https://www.google.com/search?q=react", "https://react.dev/"], "react")
        expect(rows.map((r) => r.url)).toEqual(["https://react.dev/"])
    })

    it("marks local rows and the matched run in the displayed text", () => {
        const [row] = suggestionRows(["http://localhost:3000/dashboard"], "dash")
        expect(row.local).toBe(true)
        expect(row.display).toBe("localhost:3000/dashboard")
        expect(row.display.slice(row.match![0], row.match![1])).toBe("dash")
    })

    it("shows the scheme on entries that would otherwise read the same", () => {
        const rows = suggestionRows(["https://example.com/", "http://example.com/"], "exam")
        expect(rows.map((r) => r.display)).toEqual(["https://example.com", "http://example.com"])
    })
})

describe("waitTarget and waitCopy", () => {
    it("names host:port as typed, or the host alone without a port", () => {
        expect(waitTarget("http://localhost:3000/dashboard")).toBe("localhost:3000")
        expect(waitTarget("http://myapp.test/")).toBe("myapp.test")
        expect(waitTarget("http://[::1]:5173/")).toBe("[::1]:5173")
    })

    it("writes the waiting heading and body around the target", () => {
        const c = waitCopy("waiting", "http://localhost:3000/")
        expect(c.title).toEqual({ before: "Waiting for ", code: "localhost:3000", after: "…" })
        expect(c.body.before + c.body.code + c.body.after).toBe(
            "Nothing is answering at this address yet. The page loads by itself when it does."
        )
    })

    it("says it stopped, and why, once nothing is checking", () => {
        expect(waitCopy("timeout", "http://localhost:3000/").title).toEqual({
            before: "Stopped waiting for ",
            code: "localhost:3000",
            after: ""
        })
        expect(waitCopy("timeout", "http://localhost:3000/").body.after).toBe(
            "Stopped waiting after 10 minutes. Nothing answered at this address."
        )
        expect(waitCopy("stopped", "http://localhost:3000/").body.after).toBe(
            "Nothing was answering at this address. Retry now loads it again and waits if it's still down."
        )
    })

    it("says it can't check, naming the host it could not resolve", () => {
        const c = waitCopy("unresolved", "http://myapp.test:3000/")
        expect(c.title).toEqual({ before: "Can't check ", code: "myapp.test:3000", after: " from here" })
        expect(c.body.code).toBe("myapp.test")
        expect(c.body.after).toBe(
            " doesn't resolve to this computer or your local network, so DevDeck can't tell when it starts answering. Retry now once it's running."
        )
        expect(waitCopy("failed", "http://localhost:3000/").body.after).toBe(
            "DevDeck couldn't start checking this address. Retry now once it's running."
        )
    })
})

describe("errorLabel", () => {
    it("uses Chromium's name, else the bare code", () => {
        expect(errorLabel("ERR_NAME_NOT_RESOLVED", -105)).toBe("ERR_NAME_NOT_RESOLVED")
        expect(errorLabel("", -105)).toBe("error -105")
        expect(errorLabel(undefined, -7)).toBe("error -7")
    })
})

describe("devServerState", () => {
    it("is D0 while the command is still being read", () => {
        expect(devServerState({ command: undefined, aliveId: null, recordedExists: false })).toBe("D0")
    })

    it("is D2 when there is no command to run", () => {
        expect(devServerState({ command: null, aliveId: null, recordedExists: false })).toBe("D2")
    })

    it("is D1 with a command and nothing running", () => {
        expect(devServerState({ command: "npm run dev", aliveId: null, recordedExists: false })).toBe("D1")
    })

    it("is D3 while a dev-server pane is alive, whatever else is known", () => {
        expect(devServerState({ command: "npm run dev", aliveId: "t1", recordedExists: true })).toBe("D3")
        expect(devServerState({ command: undefined, aliveId: "t1", recordedExists: true })).toBe("D3")
    })

    it("is D4 when the recorded pane is still open but its process exited", () => {
        expect(devServerState({ command: "npm run dev", aliveId: null, recordedExists: true })).toBe("D4")
    })
})

describe("commandError", () => {
    it("accepts an ordinary command, and blank (which clears)", () => {
        expect(commandError("dotnet watch run")).toBeNull()
        expect(commandError("")).toBeNull()
    })

    it("refuses line breaks and control characters", () => {
        const msg = "The command can't contain line breaks or control characters."
        expect(commandError("npm run dev\nrm -rf /")).toBe(msg)
        expect(commandError("npm\trun")).toBe(msg)
        expect(commandError("npm run dev\r")).toBe(msg)
    })

    it("refuses more than 500 characters", () => {
        expect(commandError("x".repeat(500))).toBeNull()
        expect(commandError("x".repeat(501))).toBe("Keep the command under 500 characters.")
    })
})

describe("waitAfterFailure", () => {
    // An address that accepts the TCP connect but never serves a page (-324)
    // turns probe-up -> load -> fail -> re-arm into a loop that restarts the
    // 10-minute clock forever. Main's waitStart cannot carry a start time, so
    // the renderer counts the cycles instead.
    it("waits again after an ordinary failure, and resets the count", () => {
        expect(waitAfterFailure(2, false)).toEqual({ upFailures: 0, giveUp: false })
    })

    it("counts a failure that follows the probe's all-clear", () => {
        expect(waitAfterFailure(0, true)).toEqual({ upFailures: 1, giveUp: false })
        expect(waitAfterFailure(1, true)).toEqual({ upFailures: 2, giveUp: false })
    })

    it(`gives up after ${MAX_UP_FAILURES} all-clears in a row that did not load`, () => {
        expect(waitAfterFailure(MAX_UP_FAILURES - 1, true)).toEqual({
            upFailures: MAX_UP_FAILURES,
            giveUp: true
        })
    })
})

describe("addressView", () => {
    const base = { draft: null, focused: false, overlayUp: false }

    it("shows the short form and the indicator for a loaded page", () => {
        expect(addressView({ ...base, pageUrl: "https://github.com/foo" })).toEqual({
            text: "github.com/foo",
            indicator: "secure"
        })
    })

    it("claims nothing about a page that failed to load, and shows its full URL", () => {
        // The lock said "Loaded over https" beside "This page couldn't load".
        expect(addressView({ ...base, overlayUp: true, pageUrl: "https://nosuch.example/" })).toEqual({
            text: "https://nosuch.example/",
            indicator: null
        })
        expect(addressView({ ...base, overlayUp: true, pageUrl: "http://myapp.test:3000/" }).indicator).toBeNull()
    })

    it("shows the full URL while focused and the draft while editing, with no indicator", () => {
        expect(addressView({ ...base, focused: true, pageUrl: "http://localhost:3000/" })).toEqual({
            text: "http://localhost:3000/",
            indicator: null
        })
        expect(addressView({ ...base, focused: true, draft: "loc", pageUrl: "http://localhost:3000/" }).text).toBe("loc")
        expect(addressView({ ...base, focused: true, pageUrl: "about:blank" }).text).toBe("")
    })
})

describe("addressView while a load is pending", () => {
    const base = { draft: null, focused: false, overlayUp: false }

    it("shows where it is going, not a blank field, until the load commits", () => {
        // ux 2027-01-06 #5: the field read "" for 9 s over an unroutable address.
        expect(addressView({ ...base, pageUrl: "", pendingUrl: "http://27.0.0.1:8765/" })).toEqual({
            text: "http://27.0.0.1:8765/",
            indicator: null,
            pending: true
        })
    })

    it("claims no security indicator for a page that has not loaded", () => {
        expect(addressView({ ...base, pageUrl: "about:blank", pendingUrl: "https://b.test/" }).indicator).toBeNull()
    })

    it("keeps naming the committed page while another load is pending", () => {
        // A page that stalls or vetoes the navigation must not sit under a URL it is not.
        expect(addressView({ ...base, pageUrl: "https://github.com/x", pendingUrl: "http://b.test/" })).toEqual({
            text: "github.com/x",
            indicator: "secure"
        })
        expect(
            addressView({ ...base, focused: true, pageUrl: "https://a.test/x", pendingUrl: "http://b.test/" }).text
        ).toBe("https://a.test/x")
    })

    it("shows the pending address while focused only where no page is committed", () => {
        expect(addressView({ ...base, focused: true, pageUrl: "", pendingUrl: "http://b.test/" }).text).toBe(
            "http://b.test/"
        )
    })

    it("lets the user's own draft win", () => {
        expect(addressView({ ...base, focused: true, draft: "x", pageUrl: "", pendingUrl: "http://b.test/" }).text).toBe("x")
    })
})

describe("connectingNote", () => {
    const url = "http://27.0.0.1:8765/"

    it("says nothing for the first second, or with nothing pending", () => {
        expect(connectingNote(url, 500)).toBeNull()
        expect(connectingNote(null, 20_000)).toBeNull()
    })

    it("names the destination as loading when a page is on screen", () => {
        expect(connectingNote(url, 2000, true)?.text).toBe("Loading 27.0.0.1:8765…")
    })

    it("names where it is connecting to", () => {
        expect(connectingNote(url, 2000)).toEqual({ text: "Connecting to 27.0.0.1:8765…", slow: false })
    })

    it("says there has been no answer after ten seconds, without giving up for you", () => {
        const n = connectingNote(url, 12_400)
        expect(n?.slow).toBe(true)
        expect(n?.text).toBe("No answer from 27.0.0.1:8765 after 12 s. Check the address, or keep waiting.")
    })
})

describe("overlayFocusTarget (security: a page raises these overlays at will)", () => {
    // Exploit, run-app 2026-12-17: a browsed page set location to
    // http://localhost:59999/ while the user typed in it; the wait overlay moved
    // focus from the <webview> to "Start dev server", and the user's next Space
    // ran the project's dev script. Focus that was in the page may only move to
    // the overlay itself, never to one of its controls.
    it("moves focus from the page to the inert overlay, not a control", () => {
        expect(overlayFocusTarget("WEBVIEW")).toBe("overlay")
    })

    it("moves focus from nowhere to the inert overlay, not a control", () => {
        expect(overlayFocusTarget("BODY")).toBe("overlay")
        expect(overlayFocusTarget(null)).toBe("overlay")
        expect(overlayFocusTarget(undefined)).toBe("overlay")
    })

    it("leaves focus that is elsewhere in the app (the address bar) alone", () => {
        expect(overlayFocusTarget("INPUT")).toBe("keep")
        expect(overlayFocusTarget("BUTTON")).toBe("keep")
    })
})

describe("retryOnShow", () => {
    it("retries only a wait that ran out of time", () => {
        expect(retryOnShow({ kind: "wait", phase: "timeout" })).toBe(true)
        for (const phase of ["waiting", "stopped", "unresolved", "failed"] as const)
            expect(retryOnShow({ kind: "wait", phase })).toBe(false)
        expect(retryOnShow({ kind: "error" })).toBe(false)
        expect(retryOnShow(null)).toBe(false)
    })
})

describe("addressEscape", () => {
    it("closes the list first, then clears a blocked note, then drops the draft", () => {
        expect(addressEscape({ listVisible: true, blocked: "page" })).toBe("close-list")
        expect(addressEscape({ listVisible: false, blocked: "page" })).toBe("clear-blocked")
        expect(addressEscape({ listVisible: false, blocked: "input" })).toBe("clear-blocked")
        expect(addressEscape({ listVisible: false, blocked: null })).toBe("reset-draft")
    })
})

describe("startUrl / isBlankPage", () => {
    it("opens where the project was, else its newest local address, else the blank page", () => {
        expect(startUrl({ url: "https://example.com/", recents: [] })).toBe("https://example.com/")
        expect(
            startUrl({ recents: ["https://github.com/", "http://localhost:5173/", "http://localhost:3000/"] })
        ).toBe("http://localhost:5173/")
        expect(startUrl({ recents: ["https://github.com/"] })).toBe(START_URL)
        expect(startUrl(undefined)).toBe(START_URL)
    })

    it("never starts on a search engine", () => {
        expect(START_URL).toBe("about:blank")
        expect(isBlankPage(START_URL)).toBe(true)
        expect(isBlankPage("http://localhost:3000/")).toBe(false)
    })
})

describe("withoutNoiseParams", () => {
    it("drops cache busters and tracking tags, keeping the rest verbatim", () => {
        expect(withoutNoiseParams("https://www.google.com/?zx=1798264385806")).toBe("https://www.google.com/")
        expect(withoutNoiseParams("https://a.com/p?q=a%20b&utm_source=x&gclid=1#top")).toBe("https://a.com/p?q=a%20b#top")
        expect(withoutNoiseParams("http://localhost:3000/?page=2")).toBe("http://localhost:3000/?page=2")
        expect(withoutNoiseParams("http://localhost:3000/")).toBe("http://localhost:3000/")
    })

    it("applies to the displayed address only", () => {
        expect(displayUrl("https://www.google.com/?zx=1798264385806")).toBe("www.google.com")
        expect(displayUrl("https://example.com/a?b=1&utm_medium=mail")).toBe("example.com/a?b=1")
    })
})
