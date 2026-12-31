import { createServer, type Server, type IncomingMessage, type ServerResponse } from "http"
import { createServer as createHttpsServer } from "https"
import { WebSocketServer, WebSocket } from "ws"
import { getCert } from "./tlscert"
import { app } from "electron"
import { readFileSync, mkdirSync } from "fs"
import { createHash, randomUUID } from "crypto"
import { join, dirname, basename } from "path"
import { networkInterfaces } from "os"
import { ptyEvents, replayOf, writePty, resizePty, sizeOf, hasSession, isPasting } from "./pty"
import { CLIENT_HTML, MANIFEST, ICON_SVG } from "./remoteClient"
import { PAIR_HTML, PAIR_CSP } from "./pairPage"
import {
    chooseBind,
    cookieToken,
    deviceCookie,
    clearDeviceCookie,
    originOk,
    type BindMode
} from "./guards"
import { readDir, readFileText, isWithinRoots } from "./files"
import { atomicWrite } from "./atomic"
import { listProjects } from "./projects"
import {
    authenticate,
    isAuthLockedOut,
    noteAuthFailure,
    type AuthResult
} from "./devices"
import { exitNotice } from "../shared/termExit"
import { agentStillThere, consumeDecision, decisionFor, decisionOwner, menuWaiting, typeInto } from "./decisions"
import { remoteKeyStatus, remoteStatusWord, type RemoteKeyStatus } from "../shared/remoteStatus"
import { isUsableGrid } from "../shared/ptyGrid"

export interface RemoteSession {
    termId: string
    projectId: string
    projectName: string
    projectPath: string
    tabName: string
    badge: string
    isAgent: boolean
    status: "working" | "idle" | "attention" | "waiting"
    /**
     * The desktop's DERIVED status (`deckKeyStatus`): `status`, unless there is
     * no process behind the session, in which case "not-running". The renderer
     * computes it, because only the renderer knows about pane holds and exit
     * codes; the phone shows this, never `status`. `status` stays raw because
     * decisions.ts classifies prompts from it.
     */
    keyStatus?: RemoteKeyStatus
    /** The desktop's words for `keyStatus`, filled in by `withDecisions` below. Never read from the renderer. */
    statusWord?: string
    /**
     * A permission prompt this device may answer. `options` rather than a pair of
     * fields so the wire format can grow to N choices without another protocol
     * change; `tail` so the phone can show the raw screen beside the parsed
     * question - the parsed label is the part an agent controls.
     *
     * Structurally this is `DecisionView` (src/shared/decision.ts), restated here
     * because it is a wire contract: what a paired phone parses must be spelled
     * out where the payload is defined.
     */
    pending?: {
        id: string
        kind: "menu" | "yesno"
        question: string
        tail: string
        options: { label: string; send: string }[]
    }
}

export interface ServerConfig {
    port: number
    /** Which interface to bind - see `chooseBind` in guards.ts. */
    bind: BindMode
    /** Idle-expiry window for paired devices, in days (0 = never). */
    deviceTtlDays: number
    /** Serve over HTTPS/WSS with a cached self-signed cert. */
    tls?: boolean
}

/** Result of an IPC `server:start` attempt - see `index.ts`'s handler. */
export interface ServerStartResult {
    ok: boolean
    /** Present when `ok` is false - the refusal reason, verbatim (e.g. no tailnet address). */
    reason?: string
}

export interface ServerDeps {
    getSessions: () => RemoteSession[]
    /**
     * Start a session in a project: an agent (the desktop's primary preset) or,
     * with `shell`, a plain shell. `reqId` comes back through `answerNew` so the
     * phone that asked hears a refusal instead of waiting on "starting…".
     */
    requestNewSession: (projectId: string, shell?: boolean, reqId?: string) => void
    /**
     * Bring a listed session's pane on screen on the desktop. A tab's pty is
     * spawned only when its pane mounts, so a tab restored after a restart (or
     * made in a project nobody is looking at) has no process until then; this
     * is how a phone that opens it gets it started.
     */
    requestOpenSession?: (termId: string) => void
    /** A device connected while serving through the tunnel (bind "tunnel"). Counts the experiment. */
    onTunnelConnection?: () => void
}

/** A pty this phone resized to its own screen, and the size to put back afterwards. */
interface Fit {
    orig: { cols: number; rows: number }
    applied: { cols: number; rows: number }
}

interface Client extends WebSocket {
    attached?: Set<string>
    /**
     * The device that authenticated this socket (stamped from `verifyClient`'s
     * auth result). Auth is evaluated once, at upgrade - deleting a device's
     * record in `devices.ts` does nothing to a socket that already passed
     * that check, so without this a revoked device (a stolen phone, an
     * ex-collaborator) keeps full terminal reach for as long as it holds the
     * connection open, even though its row has vanished from the Settings
     * panel. `closeDeviceSockets` below is what `devices:revoke` calls to
     * actually close it.
     */
    deviceId?: string
    /**
     * Ptys this socket has explicitly fitted to the phone ("Fit" in the page).
     * The phone page turns Fit on by default (it can be switched off there);
     * a fit is always undone on detach / disconnect so the desktop
     * pane is not left reflowed to phone width.
     */
    fits?: Map<string, Fit>
    /** Attached ptys this socket has been told the grid of (see onData). */
    sized?: Set<string>
    /**
     * Frames that arrived while a `choice` on this socket was awaiting its
     * agent-liveness probe, handled in order once it finishes. Undefined when
     * nothing is in flight. See `case "choice"`.
     */
    held?: unknown[]
    /**
     * Set when the socket closed, errored or its device was revoked. Work that
     * outlived the frame that started it (a probe's continuation, the held
     * backlog) checks this before it touches a pty: auth was checked at
     * upgrade, and a revoked device must not finish typing after the revoke.
     */
    dead?: boolean
}

/** Frames one socket may queue behind a pending probe before it is cut off. */
const MAX_HELD = 256

/** Whether `ws` may still act: not closed, not revoked, still a client. */
function socketLive(ws: Client): boolean {
    return !ws.dead && clients.has(ws) && ws.readyState === WebSocket.OPEN
}

/**
 * Undo a phone's fit, restoring the size the pty had before it. Skipped when
 * something else (the desktop pane, another phone) has resized the pty since:
 * that size is newer than ours and is not ours to overwrite.
 */
function unfit(ws: Client, id: string): void {
    const f = ws.fits?.get(id)
    if (!f) return
    ws.fits?.delete(id)
    const cur = sizeOf(id)
    if (cur && cur.cols === f.applied.cols && cur.rows === f.applied.rows)
        resizePty(id, f.orig.cols, f.orig.rows)
}

let httpServer: Server | null = null
let wss: WebSocketServer | null = null
/**
 * The interface we actually bound to, as opposed to the ones currently available.
 * The two can diverge: the bind happens once in `start()`, so bringing Tailscale
 * up afterwards leaves the server on 0.0.0.0 (every interface, LAN included)
 * while the UI would happily show the new private address — telling you you're
 * private when you are not. Reporting the real value lets the panel say so.
 */
let boundHost: string | null = null
// Bumped by every stop(). A start() that awaited (TLS cert generation) checks
// it afterwards, so a stop or a newer start issued meanwhile wins instead of
// the stale start binding a server nothing can stop any more.
let startGen = 0
let clients = new Set<Client>()
let onData: ((d: { id: string; data: string }) => void) | null = null
let onExit: ((d: { id: string; exitCode: number }) => void) | null = null
let onResize: ((d: { id: string; cols: number; rows: number }) => void) | null = null

type XtermFile = "xterm.js" | "xterm.css"
const xtermCache = new Map<XtermFile, { body: Buffer; etag: string }>()

/**
 * The two static library assets, read once per **process** rather than once per
 * request.
 *
 * These are the only two paths served above `authFor` (see `handleRequest`), so
 * anyone who can open a socket to this port can ask for them with no token, no
 * cookie and no device record. Each request used to re-read 488,663 bytes
 * synchronously and decode them as UTF-8: 3.45 ms of blocked event loop per
 * request, measured - and this is the single thread that relays every PTY byte,
 * answers every IPC call and runs `authenticate()`. ~290 requests/second is a
 * fully stalled main process. The failure throttle in `devices.ts` exists
 * because `authenticate()` was "attacker-paced, on the same thread that drives
 * the UI"; this path was an order of magnitude more expensive per request and
 * sat in FRONT of that throttle, handing an anonymous client exactly the stall
 * the throttle was added to deny them.
 *
 * The cache is per-process and never invalidated because the files live inside
 * the app bundle and cannot change while it runs. A `Buffer` rather than a
 * string so a response is a socket write of bytes already in hand, with no
 * per-request UTF-8 re-encode of half a megabyte. The ETag is content-derived,
 * which is what lets a real client fetch each file once for the life of the
 * install.
 */
function xtermAsset(file: XtermFile): { body: Buffer; etag: string } {
    const hit = xtermCache.get(file)
    if (hit) return hit
    // Resolve @xterm/xterm from node_modules at runtime (it is externalized).
    const main = require.resolve("@xterm/xterm") // .../lib/xterm.js
    const pkgDir = dirname(dirname(main))
    const path = file === "xterm.js" ? join(pkgDir, "lib", "xterm.js") : join(pkgDir, "css", "xterm.css")
    const body = readFileSync(path)
    const asset = { body, etag: `"${createHash("sha256").update(body).digest("base64url")}"` }
    xtermCache.set(file, asset)
    return asset
}

/** LAN + Tailscale (100.64.0.0/10) IPv4 addresses for building connect URLs. */
export function localAddresses(): { tailscale: string[]; lan: string[] } {
    const tailscale: string[] = []
    const lan: string[] = []
    const ifaces = networkInterfaces()
    for (const list of Object.values(ifaces)) {
        for (const ni of list ?? []) {
            if (ni.family !== "IPv4" || ni.internal) continue
            const first = Number(ni.address.split(".")[0])
            const second = Number(ni.address.split(".")[1])
            if (first === 100 && second >= 64 && second <= 127) tailscale.push(ni.address)
            else lan.push(ni.address)
        }
    }
    return { tailscale, lan }
}

function send(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
}

// Filesystem access from the phone (the read-only Files view) is confined to
// within an added project — the same defense-in-depth guard the desktop editor
// IPC uses. A remote client already has terminal (RCE) reach behind the token +
// Tailscale, so this exposes no new capability; the confinement just keeps a
// stray path from wandering outside the projects you've opened.
//
// There is deliberately no `fs:write`, `fs:files` or `http` message any more
// (round 6, item 17). They served the phone's file editor, the AI tab's
// @-mention list and the HTTP tab: three surfaces the desktop had already cut,
// kept alive only on the one server that may be reachable from the internet.
// Pairing is the trust boundary and a paired device can type into a shell, so
// this removes no capability from a paired device - what it removes is code an
// unpaired attacker would have to get through a bug in to reach: an outbound
// request relay with its own SSRF guard, and a force-write with no version
// check. An unknown `t` falls out of the switch below and is answered with
// nothing; do not add a case back without a surface that needs it.
const projectRoots = (): string[] => listProjects().projects.map((p) => p.path)
const inProject = (p: string): boolean => !!p && isWithinRoots(p, projectRoots())

/**
 * The session list as it goes on the wire: main's snapshot, plus the derived
 * status and its words, plus the pending decision for any session that has one.
 *
 * The status is the renderer's `keyStatus`, validated and put into words here
 * (shared/remoteStatus.ts) so the phone renders a word it was given instead of
 * re-deriving one from `status` - which is how it came to call a dead pane
 * `idle`. A session with no process gets no decision card: an answer would be
 * written into a terminal that has nothing listening.
 *
 * The decision is only ever READ here. Minting, the attention/waiting gate and
 * the screen binding all live in `decisions.ts` - `server.ts` classifying
 * anything itself is how the phone and the desktop would come to describe one
 * prompt two different ways.
 *
 * The projection is explicit rather than a spread of the whole record: main's
 * `PendingDecision` also carries `termId`, `tailHash` and `createdAt`, which are
 * its own bookkeeping and have no business leaving this machine. Sessions
 * without a decision carry no `pending` key at all, rather than
 * present-and-empty.
 */
function withDecisions(sessions: readonly RemoteSession[]): RemoteSession[] {
    return sessions.map((raw) => {
        const keyStatus = remoteKeyStatus(raw)
        // `pending` is main's to add, never the renderer's to pass through.
        const s: RemoteSession = { ...raw, keyStatus, statusWord: remoteStatusWord(keyStatus) }
        delete s.pending
        const d = keyStatus === "not-running" ? undefined : decisionFor(s.termId)
        if (!d) return s
        return {
            ...s,
            pending: {
                id: d.id,
                kind: d.kind,
                question: d.question,
                tail: d.tail,
                options: d.options.map((o) => ({ label: o.label, send: o.send }))
            }
        }
    })
}

/**
 * Why a `{t:"choice"}` was refused, in words the phone shows verbatim.
 *
 * The copy lives here rather than on the client because the client must not be
 * the thing that decides what a refusal means: it renders the string it is
 * given. Every refusal says something - a silent no-op over a slow phone link is
 * how you get a second tap, and a second tap on a prompt that did fire is how
 * the answer lands in whatever the agent asked next.
 */
const CHOICE_REASONS: Record<string, string> = {
    unknown: "That prompt is no longer on screen.",
    consumed: "Already answered.",
    "not-an-option": "That is not one of the offered answers.",
    "moved-on": "The terminal moved on - check it before answering again.",
    pasting: "A paste is still being typed into that terminal - answer again when it finishes.",
    exited: "The agent in that terminal has exited - nothing was sent.",
    unverified: "DevDeck couldn't confirm the agent is running - nothing was sent. Answer in the terminal."
}

/**
 * Why the desktop did not start a session the phone asked for, in the words the
 * phone shows. The renderer sends a code, never text: what a refusal says is
 * this file's to decide, as with CHOICE_REASONS.
 */
const NEW_REASONS: Record<string, string> = {
    "no-agent": "No agent set up on the PC - add one in Settings.",
    "unknown-project": "That project is no longer open on the desktop."
}

/**
 * Open "+ Agent" / "+ Shell" requests, by id, to the socket that asked. Only
 * the asker hears the answer. Bounded by time rather than size: an entry
 * that is never answered (the window was closed) is dropped after a minute.
 */
const pendingNew = new Map<string, { ws: WebSocket; timer: ReturnType<typeof setTimeout> }>()

/**
 * The renderer's answer to a `requestNewSession`. `reason` is a code from
 * NEW_REASONS; anything else reads as a plain refusal. An unknown or spent
 * `reqId` is ignored - a request is answered once.
 */
export function answerNew(reqId: string, reason?: string): void {
    const p = pendingNew.get(reqId)
    if (!p) return
    pendingNew.delete(reqId)
    clearTimeout(p.timer)
    if (!reason) send(p.ws, { t: "new:res", ok: true })
    else
        send(p.ws, {
            t: "new:res",
            ok: false,
            error: NEW_REASONS[reason] ?? "The desktop did not start it."
        })
}

export function broadcastSessions(deps: ServerDeps): void {
    const sessions = withDecisions(deps.getSessions())
    for (const c of clients) send(c, { t: "sessions", sessions })
}

/** The interface the running server is bound to; null when stopped. */
export function boundAddress(): string | null {
    return boundHost
}

export function isRunning(): boolean {
    return httpServer !== null
}

export async function start(config: ServerConfig, deps: ServerDeps): Promise<void> {
    // Decide the bind - and validate it - before touching any server
    // resources, and before calling stop(). Refusing is a valid outcome (e.g.
    // "tailscale" requested but the tailnet is down, or an unrecognised mode
    // from a stale/untyped config), and a refused restart must leave whatever
    // was already running alone rather than tearing down a healthy server
    // and starting nothing.
    const addrs = localAddresses()
    const bindChoice = chooseBind(config.bind, addrs)
    if (!bindChoice.ok) throw new Error(bindChoice.reason)
    const host = bindChoice.host
    // Through the tunnel the phone speaks HTTPS to Microsoft's edge, and the
    // tunnel reaches this server as plain HTTP on loopback. So: no local TLS,
    // but the cookie is marked Secure (and __Host-) because the browser is on https.
    const viaTunnel = config.bind === "tunnel"
    const useTls = !!config.tls && !viaTunnel
    const cookieSecure = useTls || viaTunnel

    stop()

    // Either a device's own token or the pairing token gets you in; only the
    // pairing token mints a new device. Both entry points below must agree,
    // so this is written once - an auth check that exists in two places
    // eventually disagrees in two places, and here that means one of them
    // lets someone in. A store write failure (disk full, permissions) fails
    // the request rather than the whole server.
    //
    // `allowEnroll` lets the WebSocket path (see verifyClient below) accept
    // device tokens only, never mint a new one: verifyClient can't hand a
    // fresh device token back to the client, so the HTML page is the only
    // place enrolment should happen. Without this, the client's own
    // reconnect-every-1.5s-on-close loop would mint a brand-new device (a
    // synchronous store write) on every dropped WebSocket that still carries
    // the pairing token in its URL - an unbounded loop of disk writes on the
    // main process's event loop, not the one orphan device the design
    // accepted.
    // Cookie first, then the `?token=` query param - but on *outcome*, not on
    // the cookie merely being present. A device that idles past deviceTtlDays
    // (or gets revoked) has its record dropped; if a stale cookie alone gated
    // the fallback, a fresh QR scan's `?token=` would never even be tried -
    // the request 401s, no page JS ever runs to clear anything, and the dead
    // cookie can strand the browser for up to Max-Age. So: try the cookie: if
    // it authenticates, done. Otherwise fall through and try `?token=` too
    // (the pairing path, or a device's own token in exceptional cases) -
    // whose success re-pairs cleanly and, via the caller's Set-Cookie, writes
    // over the dead cookie.
    const authFor = (
        req: IncomingMessage,
        url: URL,
        allowEnroll: boolean
    ): { auth: AuthResult; token: string } => {
        const userAgent = String(req.headers["user-agent"] ?? "")
        // The peer address the socket actually came from, which is what
        // devices.ts throttles repeated failures against. Deliberately NOT
        // X-Forwarded-For or any other header: this server is reached
        // directly over the LAN, and a caller-supplied header would let the
        // guesser pick a fresh bucket per attempt, which is the whole attack
        // the throttle exists to stop. An empty address (a socket already
        // torn down) shares one bucket rather than skipping the limit.
        const address = req.socket?.remoteAddress ?? ""
        // One request, at most one failure charged. This function tries two
        // credentials (cookie, then ?token=), which is one failed REQUEST
        // presenting two dead credentials - not two guesses. Counting both
        // halved the free budget for exactly the case the fallback exists to
        // serve: a browser holding a revoked device cookie, which then loads a
        // page, its assets and a WebSocket, and would be locked out while
        // holding a freshly scanned, valid pairing token. So `authenticate` is
        // told not to count, the lockout is checked once up front, and the
        // failure is charged here, once.
        // Through the Dev Tunnel every request arrives from 127.0.0.1, so the
        // address names no caller: any web page or process on this PC could
        // send six bad guesses and lock the paired phone out for as long as it
        // kept going. There, a matching credential (256-bit either way) always
        // succeeds and the lockout only refuses everything else. On the LAN and
        // Tailscale the address IS the caller, and the strict rule stays.
        const once = { countFailure: false, sharedAddress: viaTunnel }
        const locked = isAuthLockedOut(address)
        if (locked && !viaTunnel) return { auth: { ok: false }, token: "" }
        try {
            const cookie = cookieToken(req.headers.cookie, cookieSecure)
            if (cookie) {
                const byCookie = authenticate(
                    cookie,
                    userAgent,
                    config.deviceTtlDays,
                    allowEnroll,
                    address,
                    once
                )
                if (byCookie.ok) return { auth: byCookie, token: cookie }
            }
            const queryToken = url.searchParams.get("token") ?? ""
            if (locked && !queryToken) return { auth: { ok: false }, token: "" }
            if (!queryToken) {
                // A request carrying a dead cookie and no token is still a
                // failed attempt; one carrying no credential at all is just an
                // anonymous request and is not charged.
                if (cookie) noteAuthFailure(address)
                return { auth: { ok: false }, token: "" }
            }
            const auth = authenticate(
                queryToken,
                userAgent,
                config.deviceTtlDays,
                allowEnroll,
                address,
                once
            )
            if (!auth.ok) noteAuthFailure(address)
            return { auth, token: queryToken }
        } catch (err) {
            console.error("[server] auth store write failed:", (err as Error)?.message ?? err)
            return { auth: { ok: false }, token: "" }
        }
    }

    const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
        let url: URL
        try {
            url = new URL(req.url ?? "/", "http://localhost")
        } catch {
            // A request target like "//" or "///" fails URL parsing; letting
            // that throw here would be an uncaught exception in the request
            // listener, i.e. an unauthenticated remote client crashing the
            // Electron main process.
            res.writeHead(400, { "Content-Type": "text/plain" })
            res.end("Bad Request")
            return
        }
        // Static library assets carry nothing of the user's, and a phone that
        // cannot fetch them cannot render the page it was authenticated to
        // see - the sub-resource request is a fresh HTTP request that need not
        // carry the same credential the page did (a `?token=` enrolment does
        // not travel to a sub-resource at all, and a cookie can be absent for
        // reasons ranging from a `__Host-` prefix to a phone's cookie policy).
        // So they stay ABOVE authFor deliberately, and the cost of that
        // decision is bounded instead: read once per process (see xtermAsset),
        // answered with a 304 for any client that already has it, and never
        // re-encoded. What remains for an anonymous flood is one socket write
        // of bytes already in memory, which is what any static file server
        // costs.
        // The home-screen manifest and its icon: fixed strings compiled into
        // the app, nothing of the user's, and fetched by the browser without
        // credentials (a manifest request carries no cookie by default) - so
        // they sit above authFor for the same reason the xterm assets do.
        if (url.pathname === "/manifest.webmanifest" || url.pathname === "/icon.svg") {
            const isManifest = url.pathname === "/manifest.webmanifest"
            res.writeHead(200, {
                "Content-Type": isManifest ? "application/manifest+json" : "image/svg+xml",
                "Cache-Control": "no-cache"
            })
            res.end(isManifest ? MANIFEST : ICON_SVG)
            return
        }
        const assetName: XtermFile | null =
            url.pathname === "/xterm.js" ? "xterm.js" : url.pathname === "/xterm.css" ? "xterm.css" : null
        if (assetName) {
            const { body, etag } = xtermAsset(assetName)
            const cache: Record<string, string> = {
                ETag: etag,
                // Revalidate, do not pin. These URLs carry no version, so an
                // `immutable` year would leave a phone holding one DevDeck
                // release's xterm.js against the next release's page - a broken
                // pane with no diagnostic - for up to a year. A conditional GET
                // costs a 304 with no body and, now, no disk read.
                "Cache-Control": "no-cache"
            }
            if (req.headers["if-none-match"] === etag) {
                res.writeHead(304, cache)
                res.end()
                return
            }
            res.writeHead(200, {
                ...cache,
                "Content-Type": assetName === "xterm.js" ? "text/javascript" : "text/css",
                "Content-Length": String(body.length)
            })
            res.end(body)
            return
        }
        const { auth, token } = authFor(req, url, true)
        if (!auth.ok) {
            const headers: Record<string, string> = { "Content-Type": "text/plain" }
            // Only clear the cookie when one was actually presented (and
            // failed) - never unconditionally. SameSite=Strict already keeps
            // the real cookie off a cross-site request, but sending this
            // unconditionally would let an attacker force-log-out a victim's
            // valid device merely by getting their browser to load this URL
            // with NO credentials at all (e.g. an <img src=...> on another
            // tab) - the 401 they'd get anyway would clear a cookie the
            // request never even carried. See the comment on
            // clearDeviceCookie in guards.ts for the legitimate case this
            // still covers: a dead cookie that WAS presented and failed.
            if (cookieToken(req.headers.cookie, cookieSecure))
                headers["Set-Cookie"] = clearDeviceCookie(cookieSecure)
            // The page route alone gets a "Pair this device" form instead of
            // bare text: an iOS Home Screen app has its own cookie jar, so its
            // first launch arrives here uncredentialed with no address bar and
            // no camera path back to the QR code (see pairPage.ts). The page
            // is a constant - nothing of this request is echoed - and it is
            // served identically for "no credential", "bad credential" and
            // "locked out", so it discloses nothing authFor decided. Every
            // other path keeps the plain 401 so a script or socket probe gets
            // no HTML it did not ask for.
            if (url.pathname === "/" && (req.method === "GET" || req.method === "HEAD")) {
                headers["Content-Type"] = "text/html; charset=utf-8"
                headers["Content-Security-Policy"] = PAIR_CSP
                headers["Cache-Control"] = "no-store"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "no-referrer"
                res.writeHead(401, headers)
                res.end(PAIR_HTML)
                return
            }
            res.writeHead(401, headers)
            res.end("Unauthorized")
            return
        }
        // no-store: before device auth existed the page held no secret, so
        // caching was harmless; now every authenticated response carries a
        // Set-Cookie with a long-lived device token, and this is sometimes
        // served over plain http on the LAN path this feature supports.
        const headers: Record<string, string> = {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            Pragma: "no-cache"
        }
        // Re-issue the cookie on *every* authenticated load, not only a fresh
        // enrolment: `auth.deviceToken` is only set when a new device was
        // just minted, but the token that actually authenticated this request
        // (the cookie itself, or a query token on the re-pair path) is always
        // in `token`. Refreshing Max-Age here is what makes the cookie's own
        // lifetime slide forward with real use instead of expiring on a fixed
        // schedule from first enrolment while the server-side idle check
        // (which does slide) would have kept the device alive - see B-2.
        // Never in the URL (history, screenshots, shared links) and never in
        // page-script scope (unlike the localStorage design this replaces).
        headers["Set-Cookie"] = deviceCookie(
            auth.deviceToken ?? token,
            cookieSecure,
            config.deviceTtlDays
        )
        res.writeHead(200, headers)
        res.end(CLIENT_HTML)
    }

    const gen = startGen
    if (useTls) {
        const { key, cert } = await getCert([...addrs.tailscale, ...addrs.lan])
        if (gen !== startGen) throw new Error("Superseded by a newer start or stop.")
        httpServer = createHttpsServer({ key, cert }, handleRequest)
    } else {
        httpServer = createServer(handleRequest)
    }

    wss = new WebSocketServer({
        server: httpServer,
        path: "/ws",
        maxPayload: 25 * 1024 * 1024,
        verifyClient: (info, cb) => {
            let url: URL
            try {
                url = new URL(info.req.url ?? "/", "http://localhost")
            } catch {
                cb(false, 400, "Bad Request")
                return
            }
            // Defense in depth now that auth can ride along as an ambient
            // cookie: SameSite=Strict already keeps it off a cross-site
            // request in current browsers, but enforcement for non-HTTP(S)
            // schemes (ws:/wss:) hasn't always been consistent - see
            // originOk's comment in guards.ts.
            if (!originOk(info.req.headers.origin, info.req.headers.host)) {
                cb(false, 403, "Forbidden")
                return
            }
            // Device tokens only - no enrolment here (allowEnroll: false). See
            // the comment on authFor above for why. The cookie set on
            // enrolment is the sole path in: this upgrade request carries it
            // automatically since it's the same origin as the HTML page.
            const { auth } = authFor(info.req, url, false)
            if (!auth.ok) {
                // 401, not 1008 (a WebSocket *close* code, not a valid HTTP
                // status): `ws` writes whatever's passed here straight onto
                // the raw HTTP response line for a rejected upgrade, so 1008
                // there produces an unparseable status line that no client -
                // including a Set-Cookie header alongside it - ever applies.
                const headers: Record<string, string> = {}
                // Same reasoning as the HTTP 401 path: only clear a cookie
                // that was actually presented and failed, never unconditionally.
                if (cookieToken(info.req.headers.cookie, cookieSecure)) {
                    headers["Set-Cookie"] = clearDeviceCookie(cookieSecure)
                }
                cb(false, 401, "Unauthorized", headers)
                return
            }
            // Tag the upgrade request with which device authenticated it, so
            // the `connection` handler below can stamp the resulting socket -
            // revoking a device needs to find its live socket by this id
            // (see `closeDeviceSockets`).
            ;(info.req as IncomingMessage & { deviceId?: string }).deviceId = auth.device.id
            cb(true)
        }
    })

    wss.on("connection", (ws: Client, req: IncomingMessage & { deviceId?: string }) => {
        if (viaTunnel) deps.onTunnelConnection?.()
        ws.attached = new Set()
        ws.fits = new Map()
        ws.sized = new Set()
        ws.deviceId = req.deviceId
        clients.add(ws)
        send(ws, { t: "sessions", sessions: withDecisions(deps.getSessions()) })

        /**
         * Hand this socket's frames to `handle` in arrival order, holding them
         * while a `choice` awaits its probe. Several held choices run one after
         * another: a choice taken from the backlog re-opens the hold, and what
         * is left of the backlog waits behind it.
         */
        const deliver = (raw: unknown): void => {
            if (!socketLive(ws)) return
            if (ws.held) {
                // Bounded: a probe takes at most a few seconds, and a phone has
                // no reason to send hundreds of frames behind one tap. A flood
                // is cut off, and what it queued is dropped, never typed.
                if (ws.held.length >= MAX_HELD) {
                    ws.held = []
                    release()
                    try {
                        ws.terminate()
                    } catch {
                        /* already gone */
                    }
                    return
                }
                ws.held.push(raw)
                return
            }
            handle(raw)
        }
        const releaseHeld = (): void => {
            const backlog = ws.held ?? []
            ws.held = undefined
            while (backlog.length > 0) {
                // A socket closed or revoked while the probe ran: its backlog
                // is dropped, not replayed into the pty.
                if (!socketLive(ws)) return
                if (ws.held) {
                    ;(ws.held as unknown[]).push(...backlog)
                    return
                }
                try {
                    handle(backlog.shift())
                } catch {
                    // One bad frame must not strand the rest of the backlog.
                }
            }
        }
        const handle = (raw: unknown): void => {
            let msg: Record<string, unknown>
            try {
                msg = JSON.parse(String(raw))
            } catch {
                return
            }
            const id = typeof msg.id === "string" ? msg.id : ""
            switch (msg.t) {
                case "attach":
                    ws.attached?.add(id)
                    // Same fact as the window's re-attach replay (index.ts's
                    // `pty:create`), on the other transport and for the same
                    // reason: this is a transcript being resent so a freshly
                    // attached client has something to draw, not output that
                    // just happened. The bundled client only writes it to
                    // xterm, but a client that classifies must not have to
                    // guess - the renderer's attempts to infer exactly this
                    // are what produced attention over already-answered
                    // agents. Additive field; ignored by older clients.
                    {
                        // The host's grid FIRST, so the phone draws the replay
                        // at the width it was written at instead of re-wrapping
                        // it at its own.
                        const size = sizeOf(id)
                        if (size) {
                            send(ws, { t: "size", id, ...size })
                            ws.sized?.add(id)
                        }
                    }
                    // Minus the batched tail (pty.ts replayOf): this client is
                    // already attached, so that tail reaches it live, next.
                    send(ws, { t: "data", id, data: replayOf(id), replay: true })
                    // No live pty: ask the desktop to start it, but only for an
                    // id the renderer actually listed - never an arbitrary one.
                    // Its first output then arrives through onData, size first.
                    // An exited pty is not "unstarted": say so, and leave the
                    // desktop where it is.
                    if (!sizeOf(id) && deps.getSessions().some((s) => s.termId === id)) {
                        if (hasSession(id)) {
                            send(ws, { t: "exit", id, notice: "[process exited - restart it on the desktop]" })
                        } else {
                            deps.requestOpenSession?.(id)
                            send(ws, { t: "starting", id })
                        }
                    }
                    break
                case "detach":
                    ws.attached?.delete(id)
                    ws.sized?.delete(id)
                    unfit(ws, id)
                    break
                case "input":
                    // Through typeInto: a prompt answered by typing is spent like a tapped one.
                    if (typeof msg.data === "string") typeInto(id, msg.data)
                    break
                case "choice": {
                    // Answer a permission prompt with a token MAIN minted. A phone
                    // may replay one of main's own answer tokens, for a prompt main
                    // can still see on the screen it classified, on a session this
                    // socket is attached to, exactly once. Everything else is a
                    // refusal that says why.
                    //
                    // Be honest about what the attach check is worth: `case
                    // "attach"` takes any id the client sends, so a paired device
                    // can attach to anything it saw on the session list and clear
                    // this. It is not a boundary against a hostile paired device --
                    // `case "input"` already writes arbitrary bytes to an arbitrary
                    // pty, so pairing IS the trust boundary and this handler grants
                    // nothing beyond it. What the check buys is that a tap can only
                    // answer a session the device actually opened, which is what
                    // keeps a mis-addressed or replayed frame from firing into a
                    // terminal nobody was looking at.
                    //
                    // Note what is NOT read here: `id`. The terminal a decision
                    // belongs to comes from main's own record (`decisionOwner`,
                    // then `r.termId`), never from the wire - otherwise a device
                    // could name a session it is attached to while spending a
                    // decision minted for a different one. `id` is accepted and
                    // cross-checked below so that it cannot quietly drift into
                    // meaning something, but it is never the authority.
                    //
                    // There is deliberately no per-pty write lock. `decisionOwner`,
                    // `consumeDecision` and `writePty` are all synchronous, so from
                    // the first check to the write this is one run-to-completion
                    // block in a single-threaded main process: no other socket, no
                    // `{t:"input"}` and no `upload` can interleave. Introducing an
                    // `await` anywhere between `consumeDecision` and `writePty` is
                    // what would break that - and only then would a lock be the fix.
                    // (`writePty` hands the bytes to the pty's input queue, also
                    // synchronously. While a long paste drains, the queue CONSUMES
                    // any input that lands - main/ptyWriteQueue.ts - so this handler
                    // refuses first (`isPasting`, below) rather than spend the token
                    // and report "accepted" for bytes that were swallowed. Phone
                    // `{t:"input"}` gets no such check: a key from the phone stops
                    // the paste and is consumed, exactly like a key at the desk.)
                    //
                    // The agent-liveness probe (`agentStillThere`, decisions.ts) is
                    // the one await, and it sits BEFORE that block: the gate below
                    // runs once to decide whether to probe at all (a device that may
                    // not answer must not get to retire the card), then runs again
                    // in full after the probe, synchronously through to the write.
                    // While the probe runs this socket's later frames are held
                    // (`ws.held`), so a `{t:"input"}` sent after the tap still
                    // reaches the pty after the answer. Frames from other sockets
                    // and the desk are not held; the screen digest, re-checked
                    // after the probe, is what refuses if they moved the prompt.
                    const decisionId = typeof msg.decisionId === "string" ? msg.decisionId : ""
                    const wanted = typeof msg.send === "string" ? msg.send : ""
                    const refuse = (outcome: "unknown" | "rejected", reason: string): void => {
                        send(ws, { t: "choice:res", decisionId, outcome, reason })
                    }
                    /** The pre-spend refusals; the owning session when none applies. */
                    const gate = (): string | null => {
                        const owner = decisionOwner(decisionId)
                        if (!owner) {
                            refuse("unknown", CHOICE_REASONS.unknown)
                            return null
                        }
                        if (!ws.attached?.has(owner)) {
                            refuse("rejected", "Not attached to that session.")
                            return null
                        }
                        if (id && id !== owner) {
                            refuse("rejected", "That answer belongs to a different session.")
                            return null
                        }
                        return owner
                    }
                    const spend = (): void => {
                        // Re-checked after the probe: a device revoked while it
                        // ran has no claim on the pty any more.
                        if (!socketLive(ws)) return
                        const owner = gate()
                        if (!owner) return
                        if (isPasting(owner)) {
                            refuse("rejected", CHOICE_REASONS.pasting)
                            return
                        }
                        const r = consumeDecision(decisionId, wanted)
                        if (!r.ok) {
                            refuse(r.reason === "unknown" ? "unknown" : "rejected", CHOICE_REASONS[r.reason])
                            return
                        }
                        // `r.send` and `r.termId` - main's copy of both. And no `+ "\r"`:
                        // for a menu a trailing Return breaks the numbered selection and
                        // the ESC denial alike, and a yesno token from approval.ts
                        // already ends in one. Honour the token as recorded.
                        writePty(r.termId, r.send)
                        send(ws, { t: "choice:res", decisionId, outcome: "accepted" })
                        // The prompt is spent: push the session list so every paired
                        // device drops the card instead of offering a second tap.
                        broadcastSessions(deps)
                    }
                    const owner = gate()
                    if (!owner) break
                    // Only the session's live decision is worth a probe; a spent or
                    // retired one is refused by `spend` without one.
                    if (decisionFor(owner)?.id !== decisionId) {
                        spend()
                        break
                    }
                    ws.held = []
                    agentStillThere(owner)
                        .then((presence) => {
                            if (!socketLive(ws)) {
                                // Nothing typed for a dead socket; a retired card
                                // still has to leave every other device.
                                if (presence === "gone") broadcastSessions(deps)
                                return
                            }
                            if (presence === "alive") {
                                spend()
                                return
                            }
                            if (presence === "unknown") {
                                // Could not tell: refuse, but the card stays - the
                                // agent may well be asking (a WSL pane always is
                                // "unknown").
                                refuse("rejected", CHOICE_REASONS.unverified)
                                return
                            }
                            refuse("rejected", CHOICE_REASONS.exited)
                            // The decision was retired: drop the card everywhere.
                            broadcastSessions(deps)
                        })
                        .catch(() => refuse("rejected", CHOICE_REASONS.unverified))
                        .finally(releaseHeld)
                    break
                }
                case "resize": {
                    // An explicit "fit to my screen". Remember what the pty was
                    // at first, once, so detaching can put the desktop back.
                    const cols = Math.floor(Number(msg.cols))
                    const rows = Math.floor(Number(msg.rows))
                    // The floor is pty.ts's own (shared/ptyGrid.ts), checked
                    // here too so a fit main would drop is never recorded in
                    // `fits` as applied. It refuses degenerate grids only; a
                    // small real fit against a long prompt can still make
                    // ConPTY discard rows, as a narrow desktop pane can.
                    if (!isUsableGrid(cols, rows) || cols > 500 || rows > 300) break
                    const cur = sizeOf(id)
                    if (!cur) break
                    // The size to put back is the desktop's. If another phone
                    // is already fitting this pty, the current size is ITS
                    // phone size, so inherit that phone's original instead.
                    let orig = ws.fits?.get(id)?.orig
                    for (const c of clients) if (!orig && c !== ws) orig = c.fits?.get(id)?.orig
                    ws.fits?.set(id, { orig: orig ?? cur, applied: { cols, rows } })
                    resizePty(id, cols, rows)
                    break
                }
                case "unfit":
                    unfit(ws, id)
                    break
                case "new":
                    // Only a project that exists: an unknown id would otherwise
                    // reach the renderer and become the active project.
                    if (
                        typeof msg.projectId === "string" &&
                        listProjects().projects.some((p) => p.id === msg.projectId)
                    ) {
                        const reqId = randomUUID()
                        const timer = setTimeout(() => pendingNew.delete(reqId), 60_000)
                        pendingNew.set(reqId, { ws, timer })
                        deps.requestNewSession(msg.projectId, msg.shell === true, reqId)
                    } else {
                        send(ws, { t: "new:res", ok: false, error: NEW_REASONS["unknown-project"] })
                    }
                    break
                case "list":
                    send(ws, { t: "sessions", sessions: withDecisions(deps.getSessions()) })
                    break
                case "projects":
                    // Full project list (not just those with a live session) so the
                    // session list can offer "+ Agent" in a project with nothing
                    // running, and the Files view works before any terminal is open.
                    send(ws, {
                        t: "projects",
                        projects: listProjects().projects.map((p) => ({
                            id: p.id,
                            name: p.name,
                            path: p.path
                        }))
                    })
                    break
                case "fs:tree": {
                    const p = String(msg.path ?? "")
                    if (!inProject(p)) {
                        send(ws, { t: "fs:tree", path: p, error: "Path is outside any open project." })
                        break
                    }
                    try {
                        send(ws, { t: "fs:tree", path: p, entries: readDir(p) })
                    } catch (e) {
                        send(ws, { t: "fs:tree", path: p, error: String((e as Error)?.message ?? e) })
                    }
                    break
                }
                case "fs:read": {
                    const p = String(msg.path ?? "")
                    if (!inProject(p)) {
                        send(ws, { t: "fs:read", path: p, error: "Path is outside any open project." })
                        break
                    }
                    try {
                        send(ws, { t: "fs:read", path: p, content: readFileText(p).content })
                    } catch (e) {
                        send(ws, { t: "fs:read", path: p, error: String((e as Error)?.message ?? e) })
                    }
                    break
                }
                case "upload": {
                    // Save a base64 file from the phone, then type its path into the session.
                    // Not into a permission menu: the path's timestamp digits
                    // would select an option (a digit is select-and-confirm).
                    if (menuWaiting(id)) {
                        send(ws, { t: "upload:done", error: "A permission prompt is waiting. Answer it first, then upload." })
                        break
                    }
                    try {
                        const sess = deps.getSessions().find((s) => s.termId === id)
                        const projectPath = sess?.projectPath || app.getPath("temp")
                        const dir = join(projectPath, ".devdeck", "uploads")
                        mkdirSync(dir, { recursive: true })
                        const safe = basename(String(msg.name || "file")).replace(/[^\w.\-]/g, "_")
                        const dest = join(dir, Date.now() + "-" + safe)
                        atomicWrite(dest, Buffer.from(String(msg.data || ""), "base64"))
                        typeInto(id, dest + " ")
                        send(ws, { t: "upload:done", path: dest })
                    } catch (e) {
                        send(ws, { t: "upload:done", error: String((e as Error)?.message ?? e) })
                    }
                    break
                }
            }
        }
        ws.on("message", deliver)
        // A phone that drops (sleep, network switch) gives its fitted ptys back.
        // A `function` so `deliver` above can call it before this line runs.
        function release(): void {
            ws.dead = true
            clients.delete(ws)
            for (const id of [...(ws.fits?.keys() ?? [])]) unfit(ws, id)
        }
        ws.on("close", release)
        ws.on("error", release)
    })

    onData = ({ id, data }) => {
        for (const c of clients) {
            if (!c.attached?.has(id)) continue
            // A phone can attach before the pty exists (it opens a session it
            // just asked for as soon as the session is listed). Its first output
            // is then the first moment there is a grid to tell it about.
            if (!c.sized?.has(id)) {
                const size = sizeOf(id)
                if (size) {
                    send(c, { t: "size", id, ...size })
                    c.sized?.add(id)
                }
            }
            send(c, { t: "data", id, data })
        }
    }
    onExit = ({ id, exitCode }) => {
        // Compute the notice host-side: the DevDeck host knows its own OS, whereas a
        // remote browser client can't (and the Avast/fast-fail case is host-specific).
        const notice = exitNotice(exitCode, process.platform === "win32")
        for (const c of clients) if (c.attached?.has(id)) send(c, { t: "exit", id, notice })
    }
    onResize = ({ id, cols, rows }) => {
        for (const c of clients) {
            if (!c.attached?.has(id)) continue
            c.sized?.add(id)
            send(c, { t: "size", id, cols, rows })
        }
    }
    ptyEvents.on("data", onData)
    ptyEvents.on("exit", onExit)
    ptyEvents.on("resize", onResize)

    // ws re-emits every http server 'error' on the WebSocketServer; with no
    // listener there, a busy port became an uncaught exception that crashed
    // main. The http handler below already logs and stops, so swallow here.
    wss.on("error", () => {})
    const srv = httpServer
    httpServer.on("error", (err) => {
        console.error("[server] error:", err.message)
        // A failed listen (e.g. EADDRINUSE) must not leave isRunning()
        // reporting true for a socket that never actually bound.
        stop()
    })
    boundHost = host
    // Wait for the bind so a busy port rejects start() and the panel can say
    // why, instead of "started" followed by a silent stop.
    await new Promise<void>((resolve, reject) => {
        const onErr = (err: NodeJS.ErrnoException): void => {
            srv.off("listening", onOk)
            reject(
                err.code === "EADDRINUSE"
                    ? new Error(`Port ${config.port} is already in use. Pick another port or close the app using it.`)
                    : err
            )
        }
        const onOk = (): void => {
            srv.off("error", onErr)
            resolve()
        }
        srv.once("error", onErr)
        srv.once("listening", onOk)
        // stop() before the bind completes emits neither of the above.
        srv.once("close", () => reject(new Error("Stopped before it was listening.")))
        srv.listen(config.port, host)
    })
    const scheme = useTls ? "https" : "http"
    console.log(`[server] DevDeck remote listening on ${scheme}://${host}:${config.port}`)
}

/**
 * Close every live socket belonging to a device, right after its record is
 * deleted (`devices:revoke` in index.ts calls this immediately after
 * `devices.revokeDevice`). Auth for a WebSocket is checked once, at upgrade -
 * dropping the device's record does nothing on its own to a socket that
 * already passed that check, so without this a revoked device (a stolen
 * phone, an ex-collaborator) keeps full terminal reach for as long as it
 * holds the connection open, while its row has already vanished from the
 * Settings panel. `terminate()`, not `close()`: a device just revoked has no
 * claim on a graceful close handshake, and a hostile client could simply
 * never acknowledge one.
 */
export function closeDeviceSockets(id: string): void {
    for (const c of [...clients]) {
        if (c.deviceId !== id) continue
        c.dead = true
        c.held = []
        clients.delete(c)
        try {
            c.terminate()
        } catch {
            /* ignore */
        }
    }
}

export function stop(): void {
    startGen++
    if (onData) ptyEvents.off("data", onData)
    if (onExit) ptyEvents.off("exit", onExit)
    if (onResize) ptyEvents.off("resize", onResize)
    onData = onExit = null
    onResize = null
    for (const c of clients) {
        try {
            c.close()
        } catch {
            /* ignore */
        }
    }
    clients = new Set()
    for (const p of pendingNew.values()) clearTimeout(p.timer)
    pendingNew.clear()
    boundHost = null
    wss?.close()
    wss = null
    httpServer?.close()
    // close() only stops accepting: a keep-alive socket from before a restart
    // kept being answered by the OLD handler (an old LAN config after a switch
    // to tunnel, or after Stop). Drop them all.
    httpServer?.closeAllConnections?.()
    httpServer = null
}
