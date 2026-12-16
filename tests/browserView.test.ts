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
    commandError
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
