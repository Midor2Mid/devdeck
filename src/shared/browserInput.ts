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

const LOCAL_SUFFIXES = [".localhost", ".test", ".local", ".internal", ".lan", ".home.arpa"]

/** Parses a dotted-quad IPv4 into octets, or null if it is not one. */
function parseIPv4(host: string): number[] | null {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
    if (!m) return null
    const octets = m.slice(1).map(Number)
    return octets.every((o) => o <= 255) ? octets : null
}

/**
 * True for hosts that mean "this machine or this network": localhost, loopback,
 * private IPv4 ranges, [::1], and dev-ish suffixes. The host has no port; IPv6
 * may be bracketed or bare. A bare single-label name is NOT local on its own
 * (it only counts when typed with a port; see resolveInput).
 */
export function isLocalHost(host: string): boolean {
    let h = host.trim().toLowerCase()
    if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1)
    if (h.endsWith(".")) h = h.slice(0, -1)
    if (!h) return false
    if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true
    const ip = parseIPv4(h)
    if (ip) {
        const [a, b] = ip
        return (
            a === 127 ||
            a === 10 ||
            (a === 0 && ip.every((o) => o === 0)) ||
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
    if (parseIPv4(host)) return "domain"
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
        const rest = input.slice(scheme[0].length)
        const isHostPort = /^\d+(?:[/?#]|$)/.test(rest)
        const isUserInfo = /^[^\s/?#@]*@[^\s/?#@]/.test(rest)
        if (!isHostPort && !isUserInfo) {
            const name = scheme[1].toLowerCase()
            if (name === "http" || name === "https") {
                try {
                    new URL(input)
                    return { kind: "url", url: input }
                } catch {
                    return search()
                }
            }
            if (input.toLowerCase() === "about:blank") return { kind: "url", url: "about:blank" }
            return { kind: "blocked", reason: BLOCKED_REASON }
        }
    }

    // A host-like prefix (ended by / ? # or the end) wins over whitespace, so
    // "localhost:3000/path?q=a b" is a URL; "react hooks" and "foo.com bar" search.
    const prefix = /^[^\s/?#]+(?=[/?#]|$)/.exec(input)
    const kind = prefix ? classifyAuthority(prefix[0]) : null
    if (!kind) return search()
    const candidate = (kind === "local" ? "http://" : "https://") + input
    try {
        const parsed = new URL(candidate)
        // Keep what was typed unless whitespace needs encoding.
        return { kind: "url", url: /\s/.test(input) ? parsed.href : candidate }
    } catch {
        return search()
    }
}
