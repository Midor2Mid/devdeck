import { describe, it, expect, vi } from "vitest"
import { connect } from "net"

const h = vi.hoisted(() => {
    const { mkdtempSync } = require("fs")
    const { tmpdir } = require("os")
    const { join } = require("path")
    return { dir: mkdtempSync(join(tmpdir(), "sec-hang-")) }
})
vi.mock("electron", () => ({
    default: { app: { getPath: () => h.dir }, safeStorage: { isEncryptionAvailable: () => false } },
    app: { getPath: () => h.dir },
    safeStorage: { isEncryptionAvailable: () => false }
}))
vi.mock("../src/main/pty", async () => {
    const { EventEmitter } = require("events")
    return {
        ptyEvents: new EventEmitter(),
        sizeOf: () => null, hasSession: () => false, getBuffer: () => "", replayOf: () => "", writePty: () => {}, resizePty: () => {},
        getTail: () => "", tailDigest: () => "", tailWindow: () => ({ text: "", end: 0 })
    }
})
vi.mock("../src/main/projects", () => ({ listProjects: () => ({ projects: [], activeId: null }) }))
vi.mock("../src/main/guards", async (orig) => {
    const actual = await orig<typeof import("../src/main/guards")>()
    return { ...actual, chooseBind: () => ({ ok: true, host: "127.0.0.1" }) }
})
// Real cert generation is the window (first run, or LAN IPs changed); make it
// deterministic rather than relying on RSA keygen time.
vi.mock("../src/main/tlscert", async (orig) => {
    const actual = await orig<typeof import("../src/main/tlscert")>()
    return {
        getCert: async (ips: string[]) => {
            const c = await actual.getCert(ips)
            await new Promise((r) => setTimeout(r, 300))
            return c
        }
    }
})

const { start, stop, isRunning } = await import("../src/main/server")
const { ptyEvents } = await import("../src/main/pty")
const deps = { getSessions: () => [], requestNewSession: () => {} }
describe("start() always settles", () => {
    it("a stop() inside the new listen await does not leave start() pending forever", async () => {
        stop()
        const a = start({ port: 18821, bind: "lan", deviceTtlDays: 30, tls: false }, deps)
        stop() // e.g. a second apply's stop(), same tick as the IPC that started it
        const outcome = await Promise.race([
            a.then(() => "resolved", () => "rejected"),
            new Promise((r) => setTimeout(() => r("pending"), 1500))
        ])
        expect(outcome).not.toBe("pending")
    })
})
