// Pure derivation of the Remote settings panel's bind-status view from the
// server's raw status plus the user's bind/tls choices. Extracted out of
// RemoteSection (SettingsModal.tsx) specifically so the two exposure-sensitive
// conditions below can be unit tested directly.
//
// That matters here because the running app can't exercise the "Tailscale is
// installed but the server bound wider anyway" branch safely: contextBridge
// deep-freezes `window.api` (confirmed via the CDP harness - both plain
// reassignment and `Object.defineProperty` on `window.api.server.status`
// fail: "Cannot redefine property"), so IPC responses can't be mocked from
// the renderer, and this dev machine has no real Tailscale interface to
// produce the scenario for real. Binding "lan"/"auto" for real to manufacture
// it would expose this machine's actual Wi-Fi, which is exactly the thing
// this file exists to warn about - not an acceptable price for a test. A
// pure function taking plain data is the only way left to pin the branch
// down; see tests/remoteBindView.test.ts.
import type { ServerStatus, BindMode } from "../../preload/index"

export interface RemoteBindView {
    /** The server is actually reachable on a Tailscale address, not 0.0.0.0. */
    onTailnet: boolean
    /**
     * Tailscale came up after a bind that would now prefer it. Only "auto" is
     * defined to re-pick Tailscale when it appears, so that is the only mode
     * a "stale" bind means anything for - "lan" always resolves to 0.0.0.0 by
     * design (see `chooseBind` in main/guards.ts) regardless of whether
     * Tailscale is present, so Tailscale appearing later is irrelevant to a
     * choice that was never about it, not stale. Without this gate, a
     * deliberate "lan" pick with Tailscale installed showed this banner
     * permanently, and its own "Restart to bind privately" advice re-ran
     * `chooseBind("lan", …)`, got 0.0.0.0 again, and the banner never
     * cleared - the fix H1 in the Task 5 review closes.
     */
    staleBind: boolean
    /**
     * The dialable link is a plain LAN `http://` with no TLS. Keyed on what
     * is actually bound (`onTailnet`), not on whether Tailscale merely
     * happens to be *installed*: a "lan"/"auto" pick with Tailscale present
     * still binds 0.0.0.0 and serves a plain-LAN link, which is exactly the
     * situation this must warn about. Keying it off Tailscale's mere
     * availability (the pre-fix condition) suppressed the warning in
     * precisely that case - the fix H2 in the Task 5 review closes.
     */
    unencryptedLan: boolean
    /** Serving through the Dev Tunnel: bound to loopback, reached via Microsoft's HTTPS edge. */
    viaTunnel: boolean
}

export function deriveRemoteBindView(
    status: Pick<ServerStatus, "boundHost" | "tailscale"> | null,
    bind: BindMode,
    tls: boolean
): RemoteBindView {
    const bound = status?.boundHost ?? null
    // The tunnel binds 127.0.0.1, which is neither the tailnet nor the LAN.
    // Without this it read as "Tailscale only" (any bind but 0.0.0.0 did).
    const viaTunnel = bind === "tunnel"
    const onTailnet = !viaTunnel && !!bound && bound !== "0.0.0.0"
    const staleBind =
        bind === "auto" && !!bound && !onTailnet && (status?.tailscale.length ?? 0) > 0
    // The phone speaks HTTPS to the tunnel; nothing crosses the Wi-Fi in clear.
    const unencryptedLan = !viaTunnel && !onTailnet && !tls
    return { onTailnet, staleBind, unencryptedLan, viaTunnel }
}

/**
 * What the Remote panel may claim about pairing, keyed on whether the server
 * is RUNNING, not on whether Enable is ticked.
 *
 * Enabled is a wish; running is the fact. With Enable on and the bind refused
 * (no tailnet up) the panel said "Server: stopped" in an otherwise empty box,
 * then "Scan the QR code above" with no QR anywhere, and offered Show, Copy and
 * Regenerate on a token for a server that was not there (ux 2027-01-05 #3).
 *
 * `running` is three states: `undefined` - not asked yet (the first status
 * poll has not answered), `false` - asked, and nothing is listening, `true`.
 */
export interface RemotePairingView {
    /** The status box's first line. */
    serverLine: string
    /** Why there is no QR, said inside the status box: null when there is one, or nothing is known yet. */
    stoppedNote: string | null
    /** The empty paired-devices sentence. */
    noDevices: string
    /**
     * The pairing token row, with Regenerate, whenever remote is enabled -
     * running or not. A leaked token must be replaceable BEFORE the server is
     * exposed again; hiding Regenerate until the server ran meant the leaked
     * token was live the moment it started (security review of ux #3).
     */
    showTokenRow: boolean
    /** The token itself, Show and Copy - only for a server there to pair with. */
    showTokenValue: boolean
}

export function remotePairingView(enabled: boolean, running: boolean | undefined, bindError: string | null): RemotePairingView {
    const serverLine = running === undefined ? "Server: checking…" : running ? "Server: running" : "Server: not running"
    const stoppedNote =
        enabled && running === false
            ? "There is no QR code to scan until it runs." + (bindError ? ` ${bindError}` : "")
            : null
    const noDevices = !enabled
        ? "No devices are paired. Turn on Enable at the top to get a pairing link."
        : running
          ? "No devices are paired yet. Scan the QR code above with your phone to pair one."
          : running === false
            ? "No devices are paired yet. The server isn't running, so there is no QR code to scan."
            : "No devices are paired yet."
    return { serverLine, stoppedNote, noDevices, showTokenRow: enabled, showTokenValue: enabled && running === true }
}

/**
 * The Network cards to offer. "Auto (legacy)" is what old installs were
 * migrated to; a fresh install never had it, and listing it there - with
 * "Existing installs were migrated to this" - offered a fifth of the panel to
 * a mode nobody chose. It stays while it is the current choice, so a migrated
 * install can see what it is on and move off it.
 */
export function bindOptionsFor<T extends { value: BindMode }>(options: readonly T[], current: BindMode): T[] {
    return options.filter((o) => o.value !== "auto" || current === "auto")
}
