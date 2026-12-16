import { describe, it, expect, vi } from "vitest"

// A fake guest webContents: just enough surface for browserNet.attach.
const guests = new Map<number, unknown>()
vi.mock("electron", () => ({ webContents: { fromId: (id: number) => guests.get(id) ?? null } }))

const net = await import("../src/main/browserNet")

function fakeGuest(): { wc: unknown; msg: (method: string, params: unknown) => void; destroy: () => void } {
    let onMessage: (e: unknown, m: string, p: unknown) => void = () => undefined
    const once: Record<string, () => void> = {}
    const wc = {
        debugger: {
            attach: () => undefined,
            detach: () => undefined,
            on: (ev: string, cb: never) => {
                if (ev === "message") onMessage = cb
            },
            sendCommand: () => Promise.resolve()
        },
        once: (ev: string, cb: () => void) => {
            once[ev] = cb
        },
        isDestroyed: () => false
    }
    return { wc, msg: (m, p) => onMessage({}, m, p), destroy: () => once.destroyed?.() }
}

describe("browserNet purge on destroyed", () => {
    it("drops a guest's captured data when it is destroyed, without a netDetach", () => {
        const g = fakeGuest()
        guests.set(7, g.wc)
        net.attach(7)
        g.msg("Network.requestWillBeSent", { requestId: "r", request: { url: "http://x/?token=1" } })
        g.msg("Network.loadingFinished", { requestId: "r" })
        g.msg("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: "hi" }] })
        expect(net.getRecent(7)).toHaveLength(1)
        expect(net.getConsole(7)).toHaveLength(1)
        g.destroy()
        expect(net.getRecent(7)).toEqual([])
        expect(net.getConsole(7)).toEqual([])
    })
})
