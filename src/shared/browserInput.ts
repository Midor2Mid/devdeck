/**
 * Address-bar input rules for the built-in browser. Pure (no electron, no DOM)
 * so the renderer's address bar and main's local-host probe share one answer.
 */

/** What the address bar should do with what the user typed. */
export type ResolvedInput =
    | { kind: "url"; url: string }
    | { kind: "search"; url: string }
    | { kind: "blocked"; reason: string }

/** Prefix of the search engine URL; the encoded query is appended. */
export const SEARCH_URL = "https://www.google.com/search?q="

/** Shown when the input names a non-web scheme. */
export const BLOCKED_REASON = "DevDeck's browser only opens web addresses."

/** Known non-web schemes, blocked even when shaped like "user:pass@host". */
const NON_WEB_SCHEMES = new Set([
    "mailto", "tel", "sms", "javascript", "data", "file", "vbscript",
    "blob", "ftp", "ws", "wss", "chrome", "about"
])

const LOCAL_SUFFIXES = [".localhost", ".test", ".local", ".internal", ".lan", ".home.arpa"]

/** Parses a dotted-quad IPv4 into octets, or null if it is not one. */
function parseIPv4(host: string): number[] | null {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
    if (!m) return null
    const octets = m.slice(1).map(Number)
    return octets.every((o) => o <= 255) ? octets : null
}

/**
 * Normalises a bare host the way the WHATWG URL parser (what the webview uses)
 * will read it, so "010.0.0.1" (octal), "127.1" and "2130706433" are judged by
 * the address they actually reach. Returns lowercase, no brackets, no trailing
 * dot; null when it is not a plain host.
 */
function normalizeHost(host: string): string | null {
    let h = host.trim().toLowerCase()
    if (!h || /[\s/?#@\\]/.test(h)) return null
    if (!h.startsWith("[") && h.includes(":")) h = `[${h}]`
    try {
        h = new URL(`http://${h}`).hostname
    } catch {
        return null
    }
    if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1)
    return h.endsWith(".") ? h.slice(0, -1) : h || null
}

/**
 * True for hosts that mean "this machine or this network": localhost, loopback,
 * private IPv4 ranges, [::1], and dev-ish suffixes. Expects a hostname without
 * a port (IPv6 bracketed or bare); it is normalised through the URL parser
 * first, so numeric/octal/hex forms are judged by what they resolve to. Fails
 * closed: anything unparseable is not local. A bare single-label name is NOT
 * local on its own (it only counts with a port; see resolveInput).
 */
export function isLocalHost(host: string): boolean {
    const h = normalizeHost(host)
    if (!h) return false
    if (h === "localhost" || h === "::1") return true
    const ip = parseIPv4(h)
    if (ip) {
        const [a, b] = ip
        return (
            a === 127 ||
            a === 10 ||
            ip.every((o) => o === 0) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168)
        )
    }
    return LOCAL_SUFFIXES.some((s) => h.endsWith(s))
}

/** True when the URL's hostname is a local host. Unparseable URLs are not local. */
export function isLocalUrl(url: string): boolean {
    try {
        return isLocalHost(new URL(url).hostname)
    } catch {
        return false
    }
}

/** Splits "user@host:port" (the part before any / ? #) into host and port presence. */
function parseAuthority(authority: string): { host: string; hasPort: boolean } | null {
    const hostPort = authority.slice(authority.lastIndexOf("@") + 1)
    const v6 = /^(\[[0-9a-f:.]+\])(:\d+)?$/i.exec(hostPort)
    if (v6) return { host: v6[1], hasPort: !!v6[2] }
    const m = /^([a-z0-9._-]+)(:\d+)?$/i.exec(hostPort)
    return m ? { host: m[1], hasPort: !!m[2] } : null
}

/** "local" gets http, "domain" gets https, null is not host-like. */
function classifyAuthority(authority: string): "local" | "domain" | null {
    const parsed = parseAuthority(authority)
    if (!parsed) return null
    const { host, hasPort } = parsed
    if (isLocalHost(host)) return "local"
    // A bare name is only an address when a port says so ("myapp:8080").
    if (hasPort && !host.includes(".") && !host.startsWith("[")) return "local"
    const norm = normalizeHost(host)
    if (norm && parseIPv4(norm)) return "domain"
    // A dot and a final label of 2+ letters.
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(host)) return "domain"
    return null
}

/**
 * Decides what an address-bar entry means. Returns null for empty input.
 * Never forces https: local hosts get http, domains get https, everything else
 * is a search. Non-web schemes are blocked.
 */
export function resolveInput(text: string): ResolvedInput | null {
    const input = text.trim()
    if (!input) return null
    const search = (): ResolvedInput => ({ kind: "search", url: SEARCH_URL + encodeURIComponent(input) })

    // Explicit scheme. "host:3000" and "user:pass@host" are not schemes.
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(input)
    if (scheme) {
        const name = scheme[1].toLowerCase()
        if (input.toLowerCase() === "about:blank") return { kind: "url", url: "about:blank" }
        if (NON_WEB_SCHEMES.has(name)) return { kind: "blocked", reason: BLOCKED_REASON }
        const rest = input.slice(scheme[0].length)
        const isHostPort = /^\d+(?:[/?#]|$)/.test(rest)
        const isUserInfo = /^[^\s/?#@]*@[^\s/?#@]/.test(rest)
        if (!isHostPort && !isUserInfo) {
            if (name === "http" || name === "https") {
                try {
                    return { kind: "url", url: new URL(input).href }
                } catch {
                    return search()
                }
            }
            return { kind: "blocked", reason: BLOCKED_REASON }
        }
    }

    // A host-like prefix (ended by / ? # or the end) wins over whitespace, so
    // "localhost:3000/path?q=a b" is a URL; "react hooks" and "foo.com bar" search.
    // A backslash is a path separator to the URL parser ("evil.com\\@localhost"
    // is host evil.com), so it never belongs in a host-like prefix.
    const prefix = /^[^\s/?#\\]+(?=[/?#]|$)/.exec(input)
    const kind = prefix ? classifyAuthority(prefix[0]) : null
    if (!kind) return search()
    const candidate = (kind === "local" ? "http://" : "https://") + input
    try {
        const parsed = new URL(candidate)
        // Belt and braces: the host the URL parser reads must agree with the
        // kind we chose, else the http-vs-https decision was made on a lie.
        const local = isLocalHost(parsed.hostname) || (kind === "local" && !parsed.hostname.includes("."))
        if (local !== (kind === "local")) return search()
        // Keep what was typed unless whitespace needs encoding.
        return { kind: "url", url: /\s/.test(input) ? parsed.href : candidate }
    } catch {
        return search()
    }
}
