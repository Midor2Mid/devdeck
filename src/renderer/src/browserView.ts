// The Browser panel's decisions, kept out of the components so they can be
// tested without a renderer: what the indicator claims, which load failures
// get which overlay, how suggestions rank, and the overlay copy (UI spec
// 2026-12-16-browser-preview-ui.md §2.3, §3, §5.3, §6).
import { isLocalHost, SEARCH_URL } from "../../shared/browserInput"
import { MAX_DEV_COMMAND_LENGTH } from "./browserState"

/**
 * Where a project's browser starts when nothing better is known: a blank page
 * the panel covers with "Enter a URL or press Ctrl+L". It used to be a search
 * engine's home page, which knew nothing about the project and arrived with an
 * interstitial in the user's locale.
 */
export const START_URL = "about:blank"

/**
 * The page a project's browser opens on: where it last was, else the newest
 * local address it has loaded (the dev server, as far as DevDeck knows one),
 * else the blank start page. No port is guessed from the dev command: a
 * guessed :5173 that nothing answers would show a waiting screen for a server
 * the project may not have.
 */
export function startUrl(entry: { url?: string; recents?: readonly string[] } | undefined): string {
    if (entry?.url) return entry.url
    const local = entry?.recents?.find((r) => isPreviewLocal(r))
    return local ?? START_URL
}

/** True for the blank start page, which the panel covers with its empty state. */
export function isBlankPage(url: string): boolean {
    return url === "about:blank"
}

/**
 * Query parameters that only track or bust a cache: `zx` (Google's cache
 * buster), `utm_*` campaign tags and the ad-click ids. Dropped from what the
 * address field shows, never from the URL the page has.
 */
const NOISE_PARAM = /^(zx|utm_[a-z_]+|gclid|fbclid|msclkid|_ga|mc_eid)$/i

/** `url` without tracking/cache-busting parameters; other pairs keep their exact text. */
export function withoutNoiseParams(url: string): string {
    const q = url.indexOf("?")
    if (q < 0) return url
    const hashAt = url.indexOf("#", q)
    const query = url.slice(q + 1, hashAt < 0 ? undefined : hashAt)
    const hash = hashAt < 0 ? "" : url.slice(hashAt)
    const pairs = query.split("&")
    const kept = pairs.filter((pair) => {
        let name = pair.split("=")[0]
        try {
            name = decodeURIComponent(name)
        } catch {
            /* a malformed name is kept as typed */
        }
        return !NOISE_PARAM.test(name)
    })
    if (kept.length === pairs.length) return url
    return url.slice(0, q) + (kept.length ? "?" + kept.join("&") : "") + hash
}

/**
 * Main-frame failures that mean "nothing is answering yet" on a local address:
 * timed out, refused, name not resolved, disconnected, unreachable, connection
 * timed out, empty response. Both -7 and -118 are real.
 */
export const WAIT_ERROR_CODES: readonly number[] = [-7, -102, -105, -106, -109, -118, -324]

/** A connection-type failure the waiting screen covers. -3 (aborted) is not one. */
export function isWaitError(code: number): boolean {
    return WAIT_ERROR_CODES.includes(code)
}

/**
 * True for the address bar's idea of local (spec §5.1 rule 4): a local host,
 * or a single-label name with an explicit port ("myapp:8080"). The second half
 * is not in `isLocalUrl` because a bare name alone is not local; main's probe
 * applies the same pair, so the panel never waits on something main refuses.
 */
export function isPreviewLocal(url: string): boolean {
    let u: URL
    try {
        u = new URL(url)
    } catch {
        return false
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return false
    const host = u.hostname
    if (!host) return false
    if (isLocalHost(host)) return true
    return !host.includes(".") && !host.startsWith("[") && u.port !== ""
}

/** What a failed main-frame load shows: nothing, the waiting screen, or the error screen. */
export type LoadFailure = "ignore" | "wait" | "error"

/**
 * -3 is a load superseded by another (or stopped), and -2 is what a scheme the
 * guard refused reports. Neither is a site being down, so neither gets an
 * overlay: the error screen over a refused `file:` link would say the page
 * "couldn't load" when DevDeck chose not to load it.
 */
export function classifyLoadFailure(code: number, url: string): LoadFailure {
    if (code === -3 || code === -2) return "ignore"
    return isWaitError(code) && isPreviewLocal(url) ? "wait" : "error"
}

/** The address indicator: Local, a lock, Not secure, or nothing at all. */
export type Indicator = "local" | "secure" | "insecure" | null

/**
 * Describes the loaded page, never the typed text. Local wins over the lock:
 * it is the more useful fact in development, and it keeps the indicator in
 * step with the waiting screen's idea of local.
 */
export function securityIndicator(url: string): Indicator {
    let u: URL
    try {
        u = new URL(url)
    } catch {
        return null
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null
    if (isPreviewLocal(url)) return "local"
    return u.protocol === "https:" ? "secure" : "insecure"
}

/**
 * The URL as the unfocused field shows it: without the scheme when the
 * indicator already states it (http beside Local or Not secure, https beside
 * the lock), without a bare origin's trailing "/", and without tracking or
 * cache-busting parameters (`withoutNoiseParams`). about:blank is empty so the
 * placeholder shows.
 */
export function displayUrl(url: string): string {
    if (!url || url === "about:blank") return ""
    const ind = securityIndicator(url)
    if (!ind) return url
    let out = withoutNoiseParams(url)
    const http = url.toLowerCase().startsWith("http://")
    if ((http && ind !== "secure") || (!http && ind === "secure")) out = out.replace(/^https?:\/\//i, "")
    return stripOriginSlash(out)
}

/** "host:3000/" -> "host:3000"; a path's own trailing slash is kept. */
function stripOriginSlash(s: string): string {
    const m = /^((?:https?:\/\/)?[^/?#]+)\/$/i.exec(s)
    return m ? m[1] : s
}

/** One row of the address suggestions. */
export interface SuggestionRow {
    url: string
    /** What the row shows: displayUrl, with the scheme kept where two rows would read alike. */
    display: string
    local: boolean
    /** The matched run in `display`, [start, end), or null when it matched only the scheme. */
    match: [number, number] | null
}

export const MAX_SUGGESTIONS = 6

/**
 * Recents matching `typed`, best first: local before remote, a prefix match
 * before a substring match, then most recent (recents are newest-first).
 * Search pages are never offered - the list is a list of places.
 */
export function suggestionRows(recents: readonly string[], typed: string): SuggestionRow[] {
    const q = typed.trim().toLowerCase()
    if (!q) return []
    const scored: { url: string; local: boolean; prefix: boolean; order: number }[] = []
    recents.forEach((url, order) => {
        if (url.startsWith(SEARCH_URL)) return
        const full = url.toLowerCase()
        const bare = full.replace(/^https?:\/\//, "")
        const prefix = full.startsWith(q) || bare.startsWith(q)
        if (!prefix && !full.includes(q)) return
        scored.push({ url, local: isPreviewLocal(url), prefix, order })
    })
    scored.sort(
        (a, b) =>
            Number(b.local) - Number(a.local) || Number(b.prefix) - Number(a.prefix) || a.order - b.order
    )
    const top = scored.slice(0, MAX_SUGGESTIONS)
    const shown = top.map((s) => displayUrl(s.url))
    return top.map((s, i) => {
        // Two rows that differ only by scheme would read the same once the
        // scheme is dropped, so both keep it.
        const clash = shown.some((d, j) => j !== i && d === shown[i])
        const display = clash ? stripOriginSlash(s.url) : shown[i]
        const at = display.toLowerCase().indexOf(q.replace(/^https?:\/\//, ""))
        const len = q.replace(/^https?:\/\//, "").length
        return { url: s.url, display, local: s.local, match: at >= 0 && len > 0 ? [at, at + len] : null }
    })
}

/** host:port as the URL carries it, or the host alone when it has no explicit port. */
export function waitTarget(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

/** Text with one run set in code: before + <code>code</code> + after. */
export interface CodeText {
    before: string
    code: string
    after: string
}

/** The waiting half's states (spec §5.3): W, S1, S2, U and U′. */
export type WaitPhase = "waiting" | "timeout" | "stopped" | "unresolved" | "failed"

/** Heading and body of the waiting overlay. Copy is binding (spec §5.3). */
export function waitCopy(phase: WaitPhase, url: string): { title: CodeText; body: CodeText } {
    const target = waitTarget(url)
    const plain = (after: string): CodeText => ({ before: "", code: "", after })
    switch (phase) {
        case "waiting":
            return {
                title: { before: "Waiting for ", code: target, after: "…" },
                body: plain("Nothing is answering at this address yet. The page loads by itself when it does.")
            }
        case "timeout":
            return {
                title: { before: "Stopped waiting for ", code: target, after: "" },
                body: plain("Stopped waiting after 10 minutes. Nothing answered at this address.")
            }
        case "stopped":
            return {
                title: { before: "Stopped waiting for ", code: target, after: "" },
                body: plain(
                    "Nothing was answering at this address. Retry now loads it again and waits if it's still down."
                )
            }
        case "unresolved": {
            let host = target
            try {
                host = new URL(url).hostname
            } catch {
                /* the target is the best name there is */
            }
            return {
                title: { before: "Can't check ", code: target, after: " from here" },
                body: {
                    before: "",
                    code: host,
                    after: " doesn't resolve to this computer or your local network, so DevDeck can't tell when it starts answering. Retry now once it's running."
                }
            }
        }
        case "failed":
            return {
                title: { before: "Can't check ", code: target, after: " from here" },
                body: plain("DevDeck couldn't start checking this address. Retry now once it's running.")
            }
    }
}

/** The error overlay's name for a failure: Chromium's own, else the code. Nothing invented. */
export function errorLabel(description: string | undefined, code: number): string {
    return description && description.trim() ? description.trim() : `error ${code}`
}

/** The dev-server half of the waiting screen (spec §5.3): D0 … D4. */
export type DevState = "D0" | "D1" | "D2" | "D3" | "D4"

/**
 * `command`: undefined while it is still being read, null when there is none.
 * `aliveId`: the live dev-server pane, if any. `recordedExists`: the pane this
 * button started is still open (alive or not).
 */
export function devServerState(f: {
    command: string | null | undefined
    aliveId: string | null
    recordedExists: boolean
}): DevState {
    if (f.aliveId) return "D3"
    if (f.command === undefined) return "D0"
    if (f.command === null) return "D2"
    return f.recordedExists ? "D4" : "D1"
}

/**
 * Why the inline command field refuses `text`, or null. A blank is allowed:
 * it clears the saved command. Control characters are refused, not stripped,
 * for the reason `validDevCommand` gives: a newline typed into a pty is a
 * second command.
 */
export function commandError(text: string): string | null {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return "The command can't contain line breaks or control characters."
    if (text.length > MAX_DEV_COMMAND_LENGTH) return "Keep the command under 500 characters."
    return null
}

/** Probe all-clears in a row whose reload still failed before the panel stops waiting. */
export const MAX_UP_FAILURES = 3

/**
 * What a waiting-type failure does next. `afterProbeUp` is true when the load
 * that failed was the reload the probe's all-clear triggered. A port that
 * accepts TCP but never serves a page (-324) would otherwise loop forever:
 * probe up, reload, fail, a fresh 10-minute wait. Main's waitStart takes no
 * start time, so the cycles are counted here and, past the cap, the error
 * screen shows the real failure instead. Any other failure (a new navigation,
 * Retry now) starts the count again.
 */
export function waitAfterFailure(
    upFailures: number,
    afterProbeUp: boolean
): { upFailures: number; giveUp: boolean } {
    if (!afterProbeUp) return { upFailures: 0, giveUp: false }
    const next = upFailures + 1
    return { upFailures: next, giveUp: next >= MAX_UP_FAILURES }
}

/**
 * What the address field shows (spec §2.3). The indicator describes the
 * LOADED page, so it is absent while focused (the text is the user's) and
 * while an overlay is up (nothing loaded). With no indicator to state the
 * scheme, an overlay's URL is shown in full.
 */
export function addressView(f: {
    pageUrl: string
    draft: string | null
    focused: boolean
    overlayUp: boolean
    /** A load you asked for that has not committed yet. */
    pendingUrl?: string | null
}): { text: string; indicator: Indicator; pending?: true } {
    const full = f.pageUrl === "about:blank" ? "" : f.pageUrl
    // A pending load stands in only where no page is committed: over a first
    // load that never answers the field was blank. Where a page IS on screen,
    // the field keeps naming it - a page that stalls or vetoes the navigation
    // stays under its own address, and the destination is said in the page
    // area instead (connectingNote). No indicator: nothing has loaded.
    const pendingOnly = !!f.pendingUrl && full === ""
    if (f.draft !== null) return { text: f.draft, indicator: null }
    if (f.focused) return { text: pendingOnly ? (f.pendingUrl as string) : full, indicator: null }
    if (pendingOnly) return { text: f.pendingUrl as string, indicator: null, pending: true }
    if (f.overlayUp) return { text: full, indicator: null }
    return { text: displayUrl(f.pageUrl), indicator: securityIndicator(f.pageUrl) }
}

/** Where a newly shown overlay puts keyboard focus: on itself, or nowhere new. */
export type OverlayFocus = "overlay" | "keep"

/**
 * Focus for an overlay that just appeared, given the tag of the element that
 * had focus. A browsed page can raise the waiting screen whenever it likes (it
 * navigates itself to a closed local port), and focus in the page means the
 * user is typing there. Moving that focus onto "Start dev server" let the next
 * Space run the project's dev script (run-app, 2026-12-17). So focus from the
 * page, or from nowhere, goes to the overlay itself - inert, announced, one Tab
 * from its first control - and never to a control. Focus elsewhere in the app
 * (the address bar) is the user's and stays.
 */
export function overlayFocusTarget(activeTag: string | null | undefined): OverlayFocus {
    if (!activeTag || activeTag === "BODY" || activeTag === "WEBVIEW") return "overlay"
    return "keep"
}

/**
 * Whether showing the Browser view should retry the overlay's load by itself.
 * The panel stays mounted while hidden, so a wait can run out where nobody saw
 * it; the server may well be up by the time the user looks (final review I2).
 * Only a wait that ran out of time: one the user stopped stays stopped.
 */
export function retryOnShow(overlay: { kind: string; phase?: WaitPhase } | null): boolean {
    return overlay?.kind === "wait" && overlay.phase === "timeout"
}

/** What Escape does in the address field, given what the field is showing. */
export type AddressEscape = "close-list" | "clear-blocked" | "reset-draft"

/** Escape peels one layer: the suggestions, then a blocked note, then the draft. */
export function addressEscape(f: { listVisible: boolean; blocked: "input" | "page" | null }): AddressEscape {
    if (f.listVisible) return "close-list"
    if (f.blocked) return "clear-blocked"
    return "reset-draft"
}

/** How long a load runs before the page area says it is still connecting. */
export const CONNECTING_AFTER_MS = 1000
/** How long before it says there has been no answer. */
export const CONNECT_SLOW_MS = 10_000

/**
 * What the page area says while a load you asked for has not committed: null
 * for the first second (most loads commit inside it, and a flash of
 * "Connecting" on every click is noise), then where it is connecting to, then
 * after ten seconds that nothing has answered. It never gives up for you - a
 * dev server compiling its first page can take longer, and Stop is offered
 * instead. Pure.
 */
export function connectingNote(
    pendingUrl: string | null | undefined,
    elapsedMs: number,
    /** A page is committed and on screen: the field names it, so this names the destination. */
    pageShown = false
): { text: string; slow: boolean } | null {
    if (!pendingUrl || elapsedMs < CONNECTING_AFTER_MS) return null
    const where = displayUrl(pendingUrl) || pendingUrl
    if (elapsedMs < CONNECT_SLOW_MS) {
        return { text: pageShown ? `Loading ${where}…` : `Connecting to ${where}…`, slow: false }
    }
    return {
        text: `No answer from ${where} after ${Math.floor(elapsedMs / 1000)} s. Check the address, or keep waiting.`,
        slow: true
    }
}
