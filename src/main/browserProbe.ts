/**
 * "Is anything answering at this local address yet?" for the browser panel's
 * waiting screen, plus the webview's top-level scheme rule.
 *
 * The URL comes from the renderer, which is untrusted (a browsed page can steer
 * what the panel asks for), so this module is a network primitive a caller can
 * aim. What keeps it from being a port scanner of the internet:
 *
 *  - The host must pass `isLocalHost` here in main, not just in the renderer.
 *  - A name is resolved ONCE, every returned address must be loopback/private,
 *    and the probe then connects to that resolved IP. Re-resolving per attempt
 *    would let a DNS answer flip to a public address after the check (rebinding).
 *  - It is a bare TCP connect: nothing is written, the socket is destroyed the
 *    moment it connects. One target per webview, 1500 ms apart, 10 minutes max.
 *
 * What this does NOT do: it cannot stop a caller from probing the user's own LAN
 * (10/8, 192.168/16 are "local" by the product's definition). That is accepted -
 * the renderer can already load those addresses in the webview itself.
 */

import * as net from "net"
import { promises as dns } from "dns"
import { isLocalHost } from "../shared/browserInput"

/** Gap between connect attempts. */
export const PROBE_INTERVAL_MS = 1500
/** A single connect attempt is abandoned after this long. */
export const PROBE_TIMEOUT_MS = 1000
/** A wait stops by itself after 10 minutes without an answer. */
export const PROBE_GIVE_UP_MS = 600000

/** One resolved address, the shape `dns.promises.lookup(name, { all: true })` returns. */
export interface ResolvedAddress {
    address: string
    family: number
}

/** Injection points for tests; production uses the real clock, net and dns. */
export interface ProbeDeps {
    now?: () => number
    /** Resolves true when a TCP connection to host:port opened within timeoutMs. */
    connect?: (host: string, port: number, timeoutMs: number) => Promise<boolean>
    lookup?: (name: string) => Promise<ResolvedAddress[]>
}

/** Result of asking for a wait. */
export type StartWaitResult = { ok: true } | { ok: false; reason: "not-local" | "bad-url" }

interface Wait {
    timer: ReturnType<typeof setInterval> | null
    stopped: boolean
}

const waits = new Map<number, Wait>()

/** Parses an IPv4 dotted quad strictly; null if it is not one. */
function ipv4Octets(ip: string): number[] | null {
    if (net.isIPv4(ip) === false) return null
    return ip.split(".").map(Number)
}

function isPrivateV4(o: number[]): boolean {
    const [a, b] = o
    return (
        a === 127 ||
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        o.every((x) => x === 0)
    )
}

/**
 * True when `ip` is a literal loopback or private address: IPv4 127/8, 10/8,
 * 172.16/12, 192.168/16, 0.0.0.0; IPv6 ::1, fc00::/7 (unique local), and
 * IPv4-mapped forms of the IPv4 set. Names, and anything that is not an IP
 * literal, are false.
 */
export function isLoopbackOrPrivate(ip: string): boolean {
    if (typeof ip !== "string") return false
    const v4 = ipv4Octets(ip)
    if (v4) return isPrivateV4(v4)
    if (!net.isIPv6(ip)) return false
    const lower = ip.toLowerCase()
    if (lower === "::1") return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
    if (mapped) {
        const m = ipv4Octets(mapped[1])
        return !!m && isPrivateV4(m)
    }
    // fc00::/7: the first hextet is fc.. or fd..
    return /^f[cd][0-9a-f]{2}:/.test(lower)
}

/** Real TCP connect: writes nothing, destroys the socket on any outcome. */
function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.connect({ host, port })
        let settled = false
        const done = (up: boolean): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            socket.destroy()
            resolve(up)
        }
        const timer = setTimeout(() => done(false), timeoutMs)
        socket.once("connect", () => done(true))
        socket.once("error", () => done(false))
    })
}

async function dnsLookup(name: string): Promise<ResolvedAddress[]> {
    return dns.lookup(name, { all: true, verbatim: true })
}

/**
 * Starts waiting for `url` (the page the webview failed to load) to answer, for
 * the webview `webContentsId`. Any earlier wait for that webview is stopped
 * first, including when this one is refused. `onUp` fires at most once, on the
 * first successful connect; the wait then ends. Refuses non-http(s) URLs
 * ("bad-url") and hosts that fail `isLocalHost` ("not-local"). A name that
 * resolves to any public address is accepted here but never probed.
 */
export function startWait(
    webContentsId: number,
    url: string,
    onUp: () => void,
    opts: ProbeDeps = {}
): StartWaitResult {
    stopWait(webContentsId)
    let parsed: URL
    try {
        if (typeof url !== "string") return { ok: false, reason: "bad-url" }
        parsed = new URL(url)
    } catch {
        return { ok: false, reason: "bad-url" }
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, reason: "bad-url" }
    // The URL parser has already normalised numeric/octal forms; strip IPv6 brackets.
    const host = parsed.hostname.replace(/^\[(.*)\]$/, "$1")
    if (!host || !isLocalHost(host)) return { ok: false, reason: "not-local" }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80

    const now = opts.now ?? Date.now
    const connect = opts.connect ?? tcpConnect
    const lookup = opts.lookup ?? dnsLookup
    const started = now()
    const wait: Wait = { timer: null, stopped: false }
    waits.set(webContentsId, wait)

    const resolveTarget = async (): Promise<string | null> => {
        if (net.isIP(host)) return isLoopbackOrPrivate(host) ? host : null
        const addrs = await lookup(host)
        if (!Array.isArray(addrs) || addrs.length === 0) return null
        // Every address, not just the first: a name answering with a mix is not
        // a local name, and the OS might pick the public one on a later connect.
        if (!addrs.every((a) => a && isLoopbackOrPrivate(a.address))) return null
        return addrs[0].address
    }

    void resolveTarget()
        .catch(() => null)
        .then((target) => {
            if (wait.stopped || waits.get(webContentsId) !== wait) return
            if (!target) {
                // Unresolvable or not local: nothing to probe. The renderer's
                // own 10-minute screen still tells the user it stopped.
                stopWait(webContentsId)
                return
            }
            let inFlight = false
            wait.timer = setInterval(() => {
                if (wait.stopped) return
                if (now() - started >= PROBE_GIVE_UP_MS) {
                    stopWait(webContentsId)
                    return
                }
                if (inFlight) return
                inFlight = true
                void connect(target, port, PROBE_TIMEOUT_MS)
                    .catch(() => false)
                    .then((up) => {
                        inFlight = false
                        if (!up || wait.stopped || waits.get(webContentsId) !== wait) return
                        stopWait(webContentsId)
                        onUp()
                    })
            }, PROBE_INTERVAL_MS)
        })
    return { ok: true }
}

/** Stops the wait for one webview, if any. */
export function stopWait(webContentsId: number): void {
    const wait = waits.get(webContentsId)
    if (!wait) return
    wait.stopped = true
    if (wait.timer) clearInterval(wait.timer)
    waits.delete(webContentsId)
}

/** Stops every wait (app quit). */
export function stopAllWaits(): void {
    for (const id of [...waits.keys()]) stopWait(id)
}

/**
 * The webview's top-level navigation rule: only http:, https: and exactly
 * about:blank. Closes javascript:, file:, data:, chrome: and the rest when an
 * in-page link reaches them, not only when typed in the address bar.
 */
export function isAllowedTopLevel(url: string): boolean {
    if (typeof url !== "string") return false
    try {
        const u = new URL(url)
        if (u.protocol === "http:" || u.protocol === "https:") return true
        return u.protocol === "about:" && u.pathname === "blank"
    } catch {
        return false
    }
}
