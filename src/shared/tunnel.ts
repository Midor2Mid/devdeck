// The "Remote anywhere" tunnel's state, as main reports it and the Settings
// panel shows it. In shared/ because both sides need the shape; the logic is
// main/tunnel.ts.

export type TunnelPhase = "off" | "missing" | "signed-out" | "starting" | "up" | "down"

export interface TunnelStatus {
    phase: TunnelPhase
    /** The public URL of the forwarded port, once up. */
    url?: string
    /** "name using GitHub", as the CLI reports it, once signed in. */
    account?: string
    /** Why it is down/missing, in words a user can act on. */
    error?: string
    /** Remote connections that arrived over the tunnel, and since when (the experiment's measure). */
    usage: { connections: number; since: number; lastAt: number | null }
}
