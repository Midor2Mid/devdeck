import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
    startWait,
    stopWait,
    stopAllWaits,
    isAllowedTopLevel,
    isLoopbackOrPrivate,
    PROBE_INTERVAL_MS,
    PROBE_TIMEOUT_MS,
    PROBE_GIVE_UP_MS
} from "../src/main/browserProbe"

type Addr = { address: string; family: number }

/** Lets pending promise callbacks (lookup, connect) run under fake timers. */
async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve()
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
