import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
    startWait,
    stopWait,
    stopAllWaits,
    isAllowedTopLevel,
    isLoopbackOrPrivate,
    PROBE_INTERVAL_MS,
    PROBE_TIMEOUT_MS,
    PROBE_GIVE_UP_MS,
    LOOKUP_TIMEOUT_MS,
    MAX_PROBE_ADDRESSES
} from "../src/main/browserProbe"

type Addr = { address: string; family: number }

/** Lets pending promise callbacks (lookup, connect) run under fake timers. */
async function flush(): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve()
}

function deps(opts: { up?: () => boolean; addrs?: Addr[] } = {}) {
    const connect = vi.fn(async (_host: string, _port: number, _timeoutMs: number) => (opts.up ? opts.up() : false))
    const lookup = vi.fn(async (_name: string) => opts.addrs ?? [{ address: "127.0.0.1", family: 4 }])
    return { connect, lookup }
}

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    stopAllWaits()
    vi.useRealTimers()
})

describe("startWait", () => {
    it("uses the probe constants the spec fixes", () => {
        expect(PROBE_INTERVAL_MS).toBe(1500)
        expect(PROBE_TIMEOUT_MS).toBe(1000)
        expect(PROBE_GIVE_UP_MS).toBe(600000)
    })

    it("connects every 1500 ms with 1000 ms timeout and fires onUp once on first success", async () => {
        let up = false
        const d = deps({ up: () => up })
        const onUp = vi.fn()
        expect(startWait(1, "http://localhost:3000/app", onUp, d)).toEqual({ ok: true })
        await flush()
        expect(d.connect).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledTimes(1)
        expect(d.connect).toHaveBeenLastCalledWith("127.0.0.1", 3000, 1000)
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledTimes(2)
        expect(onUp).not.toHaveBeenCalled()

        up = true
        await vi.advanceTimersByTimeAsync(1500)
        expect(onUp).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(15000)
        expect(onUp).toHaveBeenCalledTimes(1)
        expect(d.connect).toHaveBeenCalledTimes(3)
    })

    it("gives up after 600000 ms", async () => {
        const d = deps()
        const onUp = vi.fn()
        startWait(1, "http://localhost:3000", onUp, d)
        await flush()
        await vi.advanceTimersByTimeAsync(600000)
        const calls = d.connect.mock.calls.length
        expect(calls).toBeGreaterThan(390)
        expect(calls).toBeLessThanOrEqual(400)
        await vi.advanceTimersByTimeAsync(30000)
        expect(d.connect.mock.calls.length).toBe(calls)
        expect(onUp).not.toHaveBeenCalled()
    })

    it("public resolution is refused", async () => {
        const d = deps({ up: () => true, addrs: [{ address: "8.8.8.8", family: 4 }] })
        const onUp = vi.fn()
        expect(startWait(1, "http://myapp.test:8080", onUp, d)).toEqual({ ok: true })
        await flush()
        await vi.advanceTimersByTimeAsync(10000)
        expect(d.lookup).toHaveBeenCalledWith("myapp.test")
        expect(d.connect).not.toHaveBeenCalled()
        expect(onUp).not.toHaveBeenCalled()
    })

    it("refuses a name when any one of its addresses is public", async () => {
        const d = deps({
            up: () => true,
            addrs: [
                { address: "127.0.0.1", family: 4 },
                { address: "93.184.216.34", family: 4 }
            ]
        })
        startWait(1, "http://myapp.test:8080", vi.fn(), d)
        await flush()
        await vi.advanceTimersByTimeAsync(10000)
        expect(d.connect).not.toHaveBeenCalled()
    })

    it("connects to the resolved address, not the name", async () => {
        const d = deps({ up: () => true, addrs: [{ address: "192.168.1.20", family: 4 }] })
        const onUp = vi.fn()
        startWait(1, "http://myapp.test:5173/", onUp, d)
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledWith("192.168.1.20", 5173, 1000)
        expect(d.lookup).toHaveBeenCalledTimes(1)
        expect(onUp).toHaveBeenCalledTimes(1)
    })

    it("probes an IP literal without a lookup, and defaults the port", async () => {
        const d = deps()
        startWait(1, "http://127.0.0.1/", vi.fn(), d)
        startWait(2, "http://[::1]:4000/", vi.fn(), d)
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.lookup).not.toHaveBeenCalled()
        expect(d.connect).toHaveBeenCalledWith("127.0.0.1", 80, 1000)
        expect(d.connect).toHaveBeenCalledWith("::1", 4000, 1000)
    })

    it("second wait replaces the first probe for that webview", async () => {
        const d = deps()
        const first = vi.fn()
        const second = vi.fn()
        startWait(7, "http://localhost:3000", first, d)
        startWait(7, "http://localhost:4000", second, d)
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledTimes(1)
        expect(d.connect).toHaveBeenCalledWith("127.0.0.1", 4000, 1000)
    })

    it("a replaced wait whose lookup resolves late does not start probing", async () => {
        let release: (a: Addr[]) => void = () => {}
        const slow = new Promise<Addr[]>((r) => (release = r))
        const connect = vi.fn(async () => true)
        const lookup = vi.fn().mockReturnValueOnce(slow).mockResolvedValue([{ address: "127.0.0.1", family: 4 }])
        const first = vi.fn()
        startWait(7, "http://a.test:3000", first, { connect, lookup })
        stopWait(7)
        release([{ address: "127.0.0.1", family: 4 }])
        await flush()
        await vi.advanceTimersByTimeAsync(5000)
        expect(connect).not.toHaveBeenCalled()
        expect(first).not.toHaveBeenCalled()
    })

    it("stopWait and stopAllWaits clear timers", async () => {
        const d = deps()
        startWait(1, "http://localhost:3000", vi.fn(), d)
        startWait(2, "http://localhost:3001", vi.fn(), d)
        startWait(3, "http://localhost:3002", vi.fn(), d)
        await flush()
        stopWait(1)
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledTimes(2)
        stopAllWaits()
        expect(vi.getTimerCount()).toBe(0)
        await vi.advanceTimersByTimeAsync(15000)
        expect(d.connect).toHaveBeenCalledTimes(2)
    })

    it("non-local url is refused", async () => {
        const d = deps({ up: () => true })
        expect(startWait(1, "http://example.com:3000", vi.fn(), d)).toEqual({ ok: false, reason: "not-local" })
        expect(startWait(1, "http://8.8.8.8", vi.fn(), d)).toEqual({ ok: false, reason: "not-local" })
        expect(startWait(1, "not a url", vi.fn(), d)).toEqual({ ok: false, reason: "bad-url" })
        expect(startWait(1, "file:///C:/x", vi.fn(), d)).toEqual({ ok: false, reason: "bad-url" })
        expect(startWait(1, 42 as unknown as string, vi.fn(), d)).toEqual({ ok: false, reason: "bad-url" })
        await vi.advanceTimersByTimeAsync(10000)
        expect(d.lookup).not.toHaveBeenCalled()
        expect(d.connect).not.toHaveBeenCalled()
    })

    it("a refused start leaves the previous wait for that webview stopped", async () => {
        const d = deps()
        startWait(1, "http://localhost:3000", vi.fn(), d)
        startWait(1, "http://example.com", vi.fn(), d)
        await vi.advanceTimersByTimeAsync(5000)
        expect(d.connect).not.toHaveBeenCalled()
    })
})

describe("startWait (fix round 1)", () => {
    it("tries every resolved address each tick: ::1 first, only 127.0.0.1 listening", async () => {
        const connect = vi.fn(async (host: string) => host === "127.0.0.1")
        const lookup = vi.fn(async () => [
            { address: "::1", family: 6 },
            { address: "127.0.0.1", family: 4 }
        ])
        const onUp = vi.fn()
        startWait(1, "http://localhost:3000", onUp, { connect, lookup })
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(connect).toHaveBeenCalledWith("::1", 3000, 1000)
        expect(connect).toHaveBeenCalledWith("127.0.0.1", 3000, 1000)
        expect(onUp).toHaveBeenCalledTimes(1)
    })

    it("accepts a single-label host with a port when it resolves private", async () => {
        const d = deps({ up: () => true, addrs: [{ address: "10.0.0.5", family: 4 }] })
        const onUp = vi.fn()
        expect(startWait(1, "http://myapp:8080/", onUp, d)).toEqual({ ok: true })
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.lookup).toHaveBeenCalledWith("myapp")
        expect(d.connect).toHaveBeenCalledWith("10.0.0.5", 8080, 1000)
        expect(onUp).toHaveBeenCalledTimes(1)
    })

    it("a single-label host with a port that resolves public is not probed", async () => {
        const d = deps({ up: () => true, addrs: [{ address: "8.8.4.4", family: 4 }] })
        const onEnd = vi.fn()
        expect(startWait(1, "http://myapp:8080/", vi.fn(), { ...d, onEnd })).toEqual({ ok: true })
        await flush()
        await vi.advanceTimersByTimeAsync(5000)
        expect(d.connect).not.toHaveBeenCalled()
        expect(onEnd).toHaveBeenCalledWith("public")
    })

    it("a single-label host without a port is not local", () => {
        const d = deps()
        expect(startWait(1, "http://myapp/", vi.fn(), d)).toEqual({ ok: false, reason: "not-local" })
    })

    it("onEnd reports timeout after 600000 ms, once", async () => {
        const onEnd = vi.fn()
        const onUp = vi.fn()
        startWait(1, "http://localhost:3000", onUp, { ...deps(), onEnd })
        await flush()
        await vi.advanceTimersByTimeAsync(599000)
        expect(onEnd).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(3000)
        expect(onEnd).toHaveBeenCalledTimes(1)
        expect(onEnd).toHaveBeenCalledWith("timeout")
        await vi.advanceTimersByTimeAsync(30000)
        expect(onEnd).toHaveBeenCalledTimes(1)
        expect(onUp).not.toHaveBeenCalled()
    })

    it("onEnd reports unresolved for a failed or empty lookup", async () => {
        const failing = { connect: vi.fn(async () => true), lookup: vi.fn(async () => Promise.reject(new Error("ENOTFOUND"))) }
        const onEnd1 = vi.fn()
        startWait(1, "http://nothing.test:3000", vi.fn(), { ...failing, onEnd: onEnd1 })
        const onEnd2 = vi.fn()
        startWait(2, "http://empty.test:3000", vi.fn(), { ...deps({ addrs: [] }), onEnd: onEnd2 })
        await flush()
        expect(onEnd1).toHaveBeenCalledWith("unresolved")
        expect(onEnd2).toHaveBeenCalledWith("unresolved")
        expect(failing.connect).not.toHaveBeenCalled()
    })

    it("onEnd reports public for a name with a public address", async () => {
        const onEnd = vi.fn()
        startWait(1, "http://myapp.test:8080", vi.fn(), { ...deps({ addrs: [{ address: "8.8.8.8", family: 4 }] }), onEnd })
        await flush()
        expect(onEnd).toHaveBeenCalledWith("public")
    })

    it("onEnd is not called on success, stop or replacement", async () => {
        const onEnd = vi.fn()
        startWait(1, "http://localhost:3000", vi.fn(), { ...deps({ up: () => true }), onEnd })
        startWait(2, "http://localhost:3001", vi.fn(), { ...deps(), onEnd })
        startWait(3, "http://localhost:3002", vi.fn(), { ...deps(), onEnd })
        startWait(3, "http://localhost:3003", vi.fn(), deps())
        await flush()
        stopWait(2)
        await vi.advanceTimersByTimeAsync(1500)
        stopAllWaits()
        await vi.advanceTimersByTimeAsync(700000)
        expect(onEnd).not.toHaveBeenCalled()
    })

    it("does not start a new lookup while one is pending for the same webview", async () => {
        let release: (a: Addr[]) => void = () => {}
        const lookup = vi
            .fn()
            .mockReturnValueOnce(new Promise<Addr[]>((r) => (release = r)))
            .mockResolvedValue([{ address: "127.0.0.1", family: 4 }])
        const connect = vi.fn(async () => true)
        const onUp = vi.fn()
        startWait(4, "http://a.test:3000", vi.fn(), { connect, lookup })
        await flush() // a's lookup is now in flight
        expect(lookup).toHaveBeenCalledWith("a.test")
        startWait(4, "http://b.test:3000", vi.fn(), { connect, lookup })
        startWait(4, "http://c.test:3000", onUp, { connect, lookup })
        await flush()
        expect(lookup).toHaveBeenCalledTimes(1)
        release([{ address: "127.0.0.1", family: 4 }])
        await flush()
        // b was replaced while queued, so only c looks up.
        expect(lookup).toHaveBeenCalledTimes(2)
        expect(lookup).toHaveBeenLastCalledWith("c.test")
        await vi.advanceTimersByTimeAsync(1500)
        expect(onUp).toHaveBeenCalledTimes(1)
    })

    it("a lookup that never answers ends as unresolved after 5000 ms and frees the queue", async () => {
        expect(LOOKUP_TIMEOUT_MS).toBe(5000)
        const lookup = vi
            .fn()
            .mockReturnValueOnce(new Promise<Addr[]>(() => {}))
            .mockResolvedValue([{ address: "127.0.0.1", family: 4 }])
        const connect = vi.fn(async () => true)
        const onEnd = vi.fn()
        startWait(5, "http://hung.test:3000", vi.fn(), { connect, lookup, onEnd })
        await flush()
        await vi.advanceTimersByTimeAsync(4999)
        expect(onEnd).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(onEnd).toHaveBeenCalledWith("unresolved")
        expect(connect).not.toHaveBeenCalled()
        const onUp = vi.fn()
        startWait(5, "http://next.test:3000", onUp, { connect, lookup })
        await flush()
        expect(lookup).toHaveBeenLastCalledWith("next.test")
        await vi.advanceTimersByTimeAsync(1500)
        expect(onUp).toHaveBeenCalledTimes(1)
    })

    it("stopWait forgets a hung lookup, so the next wait looks up at once", async () => {
        const lookup = vi
            .fn()
            .mockReturnValueOnce(new Promise<Addr[]>(() => {}))
            .mockResolvedValue([{ address: "127.0.0.1", family: 4 }])
        const connect = vi.fn(async () => true)
        startWait(6, "http://hung.test:3000", vi.fn(), { connect, lookup })
        await flush()
        stopWait(6)
        startWait(6, "http://next.test:3000", vi.fn(), { connect, lookup })
        await flush()
        expect(lookup).toHaveBeenCalledTimes(2)
        expect(lookup).toHaveBeenLastCalledWith("next.test")
    })

    it("probes 0.0.0.0 as 127.0.0.1", async () => {
        const d = deps({ up: () => true, addrs: [{ address: "0.0.0.0", family: 4 }] })
        startWait(1, "http://0.0.0.0:3000", vi.fn(), d)
        startWait(2, "http://zero.test:3001", vi.fn(), d)
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(d.connect).toHaveBeenCalledWith("127.0.0.1", 3000, 1000)
        expect(d.connect).toHaveBeenCalledWith("127.0.0.1", 3001, 1000)
        expect(d.connect).not.toHaveBeenCalledWith("0.0.0.0", expect.anything(), expect.anything())
    })
})

describe("isLoopbackOrPrivate", () => {
    it("accepts loopback and private addresses", () => {
        for (const a of ["127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.5", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
            expect(isLoopbackOrPrivate(a), a).toBe(true)
        }
    })
    it("rejects public and malformed addresses", () => {
        for (const a of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1", "2001:4860::8888", "::ffff:8.8.8.8", "localhost", "", "999.1.1.1"]) {
            expect(isLoopbackOrPrivate(a), a).toBe(false)
        }
    })
})

describe("isAllowedTopLevel", () => {
    it("allows http, https and about:blank only", () => {
        expect(isAllowedTopLevel("http://localhost:3000/")).toBe(true)
        expect(isAllowedTopLevel("https://example.com/a?b")).toBe(true)
        expect(isAllowedTopLevel("about:blank")).toBe(true)
        expect(isAllowedTopLevel("javascript:alert(1)")).toBe(false)
        expect(isAllowedTopLevel("file:///C:/Windows/win.ini")).toBe(false)
        expect(isAllowedTopLevel("data:text/html,<b>x</b>")).toBe(false)
        expect(isAllowedTopLevel("chrome://settings")).toBe(false)
        expect(isAllowedTopLevel("about:srcdoc")).toBe(false)
        expect(isAllowedTopLevel("devtools://devtools")).toBe(false)
        expect(isAllowedTopLevel("")).toBe(false)
        expect(isAllowedTopLevel("not a url")).toBe(false)
    })
})

describe("startWait (security review)", () => {
    // Exploit: a browsed page navigates to a local-suffix name (x.lan); on a
    // network whose DNS answers it with hundreds of private A records, every
    // 1.5 s tick opened one socket per record for 10 minutes - a LAN sweep the
    // page started and the user never asked for.
    it("connects to at most MAX_PROBE_ADDRESSES addresses per tick, however many resolve", async () => {
        const addrs = Array.from({ length: 250 }, (_, i) => ({ address: `10.0.${i >> 8}.${i & 255}`, family: 4 }))
        const d = deps({ addrs })
        startWait(1, "http://x.lan:3000", vi.fn(), d)
        await flush()
        await vi.advanceTimersByTimeAsync(1500)
        expect(MAX_PROBE_ADDRESSES).toBeLessThanOrEqual(8)
        expect(d.connect.mock.calls.length).toBeLessThanOrEqual(MAX_PROBE_ADDRESSES)
        expect(d.connect).toHaveBeenCalledWith("10.0.0.0", 3000, 1000)
    })
})
