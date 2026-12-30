import { describe, it, expect } from "vitest"
import { bindOptionsFor, remotePairingView } from "../src/renderer/src/remoteBindView"

const REFUSED = "No tailnet address found. Start Tailscale, or choose Local network."

describe("remotePairingView (ux 2027-01-05 #3)", () => {
    it("enabled but refused: no QR promised, the reason said, token hidden but Regenerate kept", () => {
        const v = remotePairingView(true, false, REFUSED)
        expect(v.serverLine).toBe("Server: not running")
        expect(v.stoppedNote).toContain(REFUSED)
        expect(v.noDevices).not.toMatch(/scan the qr code above/i)
        expect(v.showTokenValue).toBe(false)
        // A leaked token must be replaceable before the server is exposed again.
        expect(v.showTokenRow).toBe(true)
    })

    it("running: the QR is there to scan and the token can be shown", () => {
        const v = remotePairingView(true, true, null)
        expect(v.serverLine).toBe("Server: running")
        expect(v.stoppedNote).toBeNull()
        expect(v.noDevices).toMatch(/Scan the QR code above/)
        expect(v.showTokenValue).toBe(true)
        expect(v.showTokenRow).toBe(true)
    })

    it("not asked yet is its own state, not 'stopped'", () => {
        const v = remotePairingView(true, undefined, null)
        expect(v.serverLine).toBe("Server: checking…")
        expect(v.stoppedNote).toBeNull()
        expect(v.noDevices).not.toMatch(/QR/)
        expect(v.showTokenValue).toBe(false)
        expect(v.showTokenRow).toBe(true)
    })

    it("off: points at Enable, never at a QR", () => {
        const v = remotePairingView(false, false, null)
        expect(v.noDevices).toMatch(/Turn on Enable/)
        expect(v.stoppedNote).toBeNull()
        expect(v.showTokenValue).toBe(false)
        // Regenerate stays reachable with remote off: a leaked token is
        // replaced before anything is exposed again.
        expect(v.showTokenRow).toBe(true)
    })

    it("stopped with no recorded reason still says why there is no QR", () => {
        expect(remotePairingView(true, false, null).stoppedNote).toBe("There is no QR code to scan until it runs.")
    })
})

describe("bindOptionsFor", () => {
    const opts = [{ value: "tailscale" as const }, { value: "tunnel" as const }, { value: "lan" as const }, { value: "auto" as const }]
    it("hides Auto (legacy) on an install that is not on it", () => {
        expect(bindOptionsFor(opts, "tailscale").map((o) => o.value)).toEqual(["tailscale", "tunnel", "lan"])
    })
    it("keeps it while it is the current choice, so it can be seen and left", () => {
        expect(bindOptionsFor(opts, "auto").map((o) => o.value)).toEqual(["tailscale", "tunnel", "lan", "auto"])
    })
})
