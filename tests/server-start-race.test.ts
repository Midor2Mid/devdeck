import { describe, it, expect, vi } from "vitest"
import { connect } from "net"

const h = vi.hoisted(() => {
    const { mkdtempSync } = require("fs")
    const { tmpdir } = require("os")
    const { join } = require("path")
    return { dir: mkdtempSync(join(tmpdir(), "sec-race-")) }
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
const { pairingToken, listDevices } = await import("../src/main/devices")
import { request } from "https"
const pairVia = (port: number): Promise<{ status: number; cookie: string }> =>
    new Promise((res) => {
        const r = request({ host: "127.0.0.1", port, path: "/?token=" + encodeURIComponent(pairingToken()), rejectUnauthorized: false, headers: { "user-agent": "attacker" } }, (m) => {
            m.resume(); res({ status: m.statusCode ?? 0, cookie: String(m.headers["set-cookie"] ?? "") })
        })
        r.on("error", () => res({ status: 0, cookie: "" }))
        r.end()
    })

const alive = (port: number): Promise<boolean> =>
    new Promise((res) => {
        const s = connect(port, "127.0.0.1")
        s.once("connect", () => { s.destroy(); res(true) })
        s.once("error", () => res(false))
    })

const deps = { getSessions: () => [], requestNewSession: () => {} }

describe("overlapping start() leaves no orphan listener", () => {
    it("after stop(), nothing is listening and no pty listener is left", async () => {
        // Two applies close together (e.g. TLS on, then a port edit 300ms later),
        // both inside getCert. The renderer's applySeq only orders the RESULTS.
        const a = start({ port: 18811, bind: "lan", deviceTtlDays: 30, tls: true }, deps)
        await new Promise((r) => setTimeout(r, 100))
        const b = start({ port: 18812, bind: "lan", deviceTtlDays: 30, tls: true }, deps)
        await Promise.allSettled([a, b])
        // User switches remote OFF.
        stop()
        await new Promise((r) => setTimeout(r, 100))
        expect(isRunning()).toBe(false)
        const orphan = await alive(18811)
        const dataListeners = ptyEvents.listenerCount("data")
        const paired = await pairVia(18811)
        expect({ orphan, dataListeners, pairStatus: paired.status }).toEqual({ orphan: false, dataListeners: 0, pairStatus: 0 })
    }, 60000)

    it("stop() during a TLS start's cert step means nothing comes up", async () => {
        stop()
        const a = start({ port: 18813, bind: "lan", deviceTtlDays: 30, tls: true }, deps)
        await new Promise((r) => setTimeout(r, 100))
        stop() // "Remote" switched off while the start is in getCert
        await Promise.allSettled([a])
        await new Promise((r) => setTimeout(r, 100))
        const up = await alive(18813)
        const running = isRunning()
        stop()
        expect({ up, running }).toEqual({ up: false, running: false })
    }, 60000)
})
