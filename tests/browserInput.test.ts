import { describe, expect, it } from "vitest"
import {
    BLOCKED_REASON,
    SEARCH_URL,
    isLocalHost,
    isLocalUrl,
    resolveInput
} from "../src/shared/browserInput"

describe("resolveInput", () => {
    const urlCases: Array<[string, string]> = [
        ["localhost:3000", "http://localhost:3000"],
        ["myapp.test:3000/x", "http://myapp.test:3000/x"],
        ["api.localhost", "http://api.localhost"],
        ["127.0.0.1:8080", "http://127.0.0.1:8080"],
        ["[::1]:5173", "http://[::1]:5173"],
        ["192.168.1.20:3000", "http://192.168.1.20:3000"],
        ["172.20.0.5", "http://172.20.0.5"],
        ["172.32.0.1", "https://172.32.0.1"],
        ["myapp:8080", "http://myapp:8080"],
        ["example.com", "https://example.com"],
        ["https://x.dev/a?b=c", "https://x.dev/a?b=c"],
        ["http://example.com", "http://example.com/"],
        ["about:blank", "about:blank"],
        ["user:pass@example.com", "https://user:pass@example.com"],
        ["  localhost:3000  ", "http://localhost:3000"],
        ["localhost:3000/path?q=a b", "http://localhost:3000/path?q=a%20b"]
    ]
    it.each(urlCases)("%s -> url %s", (input, expected) => {
        expect(resolveInput(input)).toEqual({ kind: "url", url: expected })
    })

    it("searches plain words", () => {
        expect(resolveInput("react hooks")).toEqual({
            kind: "search",
            url: `${SEARCH_URL}react%20hooks`
        })
        expect(resolveInput("todo")).toEqual({ kind: "search", url: `${SEARCH_URL}todo` })
    })

    it("searches a domain followed by words (whitespace is not a host boundary)", () => {
        expect(resolveInput("foo.com bar")).toEqual({
            kind: "search",
            url: `${SEARCH_URL}foo.com%20bar`
        })
    })

    it.each(["javascript:alert(1)", "data:text/html,x", "file:///c:/x", "vbscript:x", "chrome://settings"])(
        "blocks %s",
        (input) => {
            expect(resolveInput(input)).toEqual({ kind: "blocked", reason: BLOCKED_REASON })
        }
    )

    it.each(["JaVaScRiPt:alert(1)", "  javascript:alert(1)", "javascript:alert(1)@example.com", "mailto:x", "mailto:a@example.com", "ABOUT:settings"])(
        "blocks %s (case, padding, userinfo shape)",
        (input) => {
            expect(resolveInput(input)).toEqual({ kind: "blocked", reason: BLOCKED_REASON })
        }
    )

    it("allows ABOUT:BLANK and searches a scheme split by a tab", () => {
        expect(resolveInput("ABOUT:BLANK")).toEqual({ kind: "url", url: "about:blank" })
        expect(resolveInput("java\tscript:alert(1)")?.kind).toBe("search")
    })

    it("judges numeric hosts by what the URL parser reads", () => {
        // Octal 010 is 8.x (public): https, never cleartext http.
        expect(resolveInput("010.0.0.1")).toEqual({ kind: "url", url: "https://010.0.0.1" })
        expect(resolveInput("012.0.0.1")).toEqual({ kind: "url", url: "http://012.0.0.1" })
        expect(resolveInput("0177.0.0.1")).toEqual({ kind: "url", url: "http://0177.0.0.1" })
        expect(resolveInput("127.1")).toEqual({ kind: "url", url: "http://127.1" })
        expect(resolveInput("0x7f.1")).toEqual({ kind: "url", url: "http://0x7f.1" })
        expect(resolveInput("2130706433:3000")).toEqual({ kind: "url", url: "http://2130706433:3000" })
    })

    it.each(["evil.com\\@localhost", "evil.com\\@127.0.0.1:3000", "localhost\\@evil.com"])(
        "searches %s (backslash in the host part never makes a URL)",
        (input) => {
            expect(resolveInput(input)).toEqual({
                kind: "search",
                url: SEARCH_URL + encodeURIComponent(input)
            })
        }
    )

    it("returns null for empty input", () => {
        expect(resolveInput("  ")).toBeNull()
        expect(resolveInput("")).toBeNull()
    })

    it("searches an unparseable explicit http url instead of throwing", () => {
        expect(resolveInput("http://")?.kind).toBe("search")
    })
})

describe("isLocalHost", () => {
    it.each([
        "localhost", "LOCALHOST", "api.localhost", "127.0.0.1", "127.9.9.9", "0.0.0.0",
        "::1", "[::1]", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.0.1",
        "012.0.0.1", "0177.0.0.1", "2130706433", "0x7f.1", "127.1", "localhost.",
        "a.test", "a.local", "a.internal", "a.lan", "a.home.arpa"
    ])("%s is local", (h) => expect(isLocalHost(h)).toBe(true))

    it.each([
        "010.0.0.1", "example.com", "10.example.com", "a/b", "localhost/x", "127.0.0.1@example.com", "172.15.0.1", "172.32.0.1", "192.169.0.1",
        "8.8.8.8", "myapp", "notlocalhost", "1.2.3", "300.1.1.1", ""
    ])("%s is not local", (h) => expect(isLocalHost(h)).toBe(false))
})

describe("isLocalUrl", () => {
    it("checks the hostname", () => {
        expect(isLocalUrl("http://localhost:3000/x")).toBe(true)
        expect(isLocalUrl("http://[::1]:5173")).toBe(true)
        expect(isLocalUrl("https://example.com")).toBe(false)
        expect(isLocalUrl("not a url")).toBe(false)
    })
})
