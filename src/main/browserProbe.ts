/**
 * "Is anything answering at this local address yet?" for the browser panel's
 * waiting screen, plus the webview's top-level scheme rule.
 *
 * The URL comes from the renderer, which is untrusted (a browsed page can steer
 * what the panel asks for), so this module is a network primitive a caller can
 * aim. What keeps it from being a port scanner of the internet:
 *
 *  - The host must pass `isLocalHost` here in main, not just in the renderer,
 *    or be a single-label name with an explicit port (`myapp:8080`).
 *  - A name is resolved ONCE, every returned address must be loopback/private,
 *    and the probe then connects to that resolved IP. Re-resolving per attempt
 *    would let a DNS answer flip to a public address after the check (rebinding).
 *  - It is a bare TCP connect: nothing is written, the socket is destroyed the
 *    moment it connects. One target per webview, 1500 ms apart, 10 minutes max,
 *    and at most one DNS lookup in flight per webview.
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
/**
 * A name lookup that has not answered after this long counts as "unresolved".
 * Without it a hung resolver would hold the per-webview lookup queue forever,
 * and every later wait for that webview would sit behind it.
 */
export const LOOKUP_TIMEOUT_MS = 5000
/**
 * At most this many resolved addresses are probed. A name a browsed page picked
 * (x.lan) can resolve, on a network whose DNS the user does not control, to
 * hundreds of private addresses; probing them all is a LAN sweep every tick.
 * Real dev names answer with one or two (localhost: ::1 and 127.0.0.1).
 */
export const MAX_PROBE_ADDRESSES = 4

/** One resolved address, the shape `dns.promises.lookup(name, { all: true })` returns. */
export interface ResolvedAddress {
    address: string
    family: number
}

/** Why a wait ended without the address answering. */
export type WaitEndReason = "timeout" | "unresolved" | "public"

/** Injection points for tests, plus the end notification; production uses the real clock, net and dns. */
export interface ProbeDeps {
    now?: () => number
    /** Resolves true when a TCP connection to host:port opened within timeoutMs. */
    connect?: (host: string, port: number, timeoutMs: number) => Promise<boolean>
    lookup?: (name: string) => Promise<ResolvedAddress[]>
    /**
     * Called once when the wait ends without success: 10 minutes ran out
     * ("timeout"), the name did not resolve ("unresolved"), or it resolved to
     * any address that is not loopback/private ("public"). Not called when the
     * wait is stopped or replaced, and not after `onUp`.
     */
    onEnd?: (reason: WaitEndReason) => void
}

/** Result of asking for a wait. */
export type StartWaitResult = { ok: true } | { ok: false; reason: "not-local" | "bad-url" }

interface Wait {
    timer: ReturnType<typeof setInterval> | null
    stopped: boolean
}

const waits = new Map<number, Wait>()

/**
 * The newest lookup started for each webview. A new wait waits for it to settle
 * before resolving its own name, so a renderer re-sending waitStart cannot
 * stack concurrent DNS lookups; a wait replaced while queued never looks up.
 */
const lookups = new Map<number, Promise<unknown>>()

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
 * first successful connect; the wait then ends. `opts.onEnd` reports a wait
 * that ended without success.
 *
 * Refuses non-http(s) URLs ("bad-url"). The host must pass `isLocalHost`, or be
 * a single-label name with an explicit port (`myapp:8080`) - the address bar's
 * own definition of local; anything else is "not-local". A name (either kind)
 * is accepted here but probed only if EVERY address it resolves to is
 * loopback/private.
 */
export function startWait(
    webContentsId: number,
    url: string,
    onUp: () => void,
    opts: ProbeDeps = {}
): StartWaitResult {
    cancelWait(webContentsId)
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
    const singleLabelWithPort = !!host && !host.includes(".") && !net.isIP(host) && parsed.port !== ""
    if (!host || !(isLocalHost(host) || singleLabelWithPort)) return { ok: false, reason: "not-local" }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80

    const now = opts.now ?? Date.now
    const connect = opts.connect ?? tcpConnect
    const lookup = opts.lookup ?? dnsLookup
    const started = now()
    const wait: Wait = { timer: null, stopped: false }
    waits.set(webContentsId, wait)
    const live = (): boolean => !wait.stopped && waits.get(webContentsId) === wait
    const end = (reason: WaitEndReason): void => {
        cancelWait(webContentsId)
        opts.onEnd?.(reason)
    }

    type Target = { ok: true; addrs: string[] } | { ok: false; reason: "unresolved" | "public" }
    const resolveTarget = async (): Promise<Target> => {
        if (net.isIP(host)) return isLoopbackOrPrivate(host) ? { ok: true, addrs: [host] } : { ok: false, reason: "public" }
        let addrs: ResolvedAddress[]
        try {
            let timer: ReturnType<typeof setTimeout> | undefined
            const timedOut = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error("lookup timed out")), LOOKUP_TIMEOUT_MS)
                // Cleared in finally anyway; this only keeps a hung lookup from delaying quit.
                timer.unref()
            })
            try {
                addrs = await Promise.race([lookup(host), timedOut])
            } finally {
                clearTimeout(timer)
            }
        } catch {
            return { ok: false, reason: "unresolved" }
        }
        if (!Array.isArray(addrs) || addrs.length === 0) return { ok: false, reason: "unresolved" }
        // Every address, not just the first: a name answering with a mix is not
        // a local name, and the OS might pick the public one on a later connect.
        if (!addrs.every((a) => a && isLoopbackOrPrivate(a.address))) return { ok: false, reason: "public" }
        return { ok: true, addrs: addrs.map((a) => a.address) }
    }

    const previous = lookups.get(webContentsId)
    const resolved = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
        live() ? resolveTarget() : null
    )
    lookups.set(webContentsId, resolved)
    void resolved.finally(() => {
        if (lookups.get(webContentsId) === resolved) lookups.delete(webContentsId)
    })

    void resolved.then((target) => {
        if (!target || !live()) return
        if (!target.ok) {
            end(target.reason)
            return
        }
        // 0.0.0.0 means "this machine" to a server binding it, but connecting to
        // it is not portable (Windows refuses); 127.0.0.1 reaches the same listener.
        const addrs = [...new Set(target.addrs.map((a) => (a === "0.0.0.0" ? "127.0.0.1" : a)))].slice(
            0,
            MAX_PROBE_ADDRESSES
        )
        let inFlight = false
        wait.timer = setInterval(() => {
            if (!live()) return
            if (now() - started >= PROBE_GIVE_UP_MS) {
                end("timeout")
                return
            }
            if (inFlight) return
            inFlight = true
            // Every resolved address, in parallel: on Windows `localhost` lists
            // ::1 first, and a dev server bound only to 127.0.0.1 must still count
            // (Chromium falls back across addresses, so it would load the page).
            const attempts = addrs.map((a) => connect(a, port, PROBE_TIMEOUT_MS).catch(() => false))
            void Promise.all(attempts).then((results) => {
                inFlight = false
                if (!results.some(Boolean) || !live()) return
                cancelWait(webContentsId)
                onUp()
            })
        }, PROBE_INTERVAL_MS)
    })
    return { ok: true }
}

/**
 * Ends a wait but leaves the lookup queue alone: startWait calls this before
 * queueing its own lookup, and dropping the queue there would let a renderer
 * re-sending waitStart run lookups side by side.
 */
function cancelWait(webContentsId: number): void {
    const wait = waits.get(webContentsId)
    if (!wait) return
    wait.stopped = true
    if (wait.timer) clearInterval(wait.timer)
    waits.delete(webContentsId)
}

/**
 * Stops the wait for one webview, if any (Stop waiting, navigation away, the
 * webview destroyed). Also forgets its pending lookup, so the next wait for
 * this webview does not queue behind a resolver that is still out.
 */
export function stopWait(webContentsId: number): void {
    cancelWait(webContentsId)
    lookups.delete(webContentsId)
}

/** Stops every wait (app quit). */
export function stopAllWaits(): void {
    for (const id of [...waits.keys()]) stopWait(id)
    // A lookup still pending is now orphaned (its wait is stopped); forgetting it
    // keeps a hung resolver from queueing the next wait behind it.
    lookups.clear()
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
