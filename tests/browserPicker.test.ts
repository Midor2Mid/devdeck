import { describe, it, expect, vi } from "vitest"
import { EventEmitter } from "node:events"
import vm from "node:vm"
import type { WebContents } from "electron"

vi.mock("electron", () => ({}))

import { PICK_CANCEL_CODE, PICK_WORLD_ID, PICKER_CODE, pickHandlers } from "../src/main/browserPicker"

// --- the IPC factory, against fake webContents --------------------------------

type Exec = { world: number; code: string; gesture: unknown }

function fakeGuest(id: number, host: number, answer: () => Promise<unknown>, type = "webview") {
    const em = new EventEmitter()
    const calls: Exec[] = []
    const wc = Object.assign(em, {
        id,
        getType: () => type,
        hostWebContents: { id: host },
        executeJavaScriptInIsolatedWorld: (world: number, scripts: { code: string }[], gesture?: boolean) => {
            calls.push({ world, code: scripts[0].code, gesture })
            return answer()
        }
    })
    return { wc: wc as unknown as WebContents, em, calls }
}

const mine = { id: 1 }
const picked = { selector: "div > a", tag: "a", text: "hi", url: "https://x.test/" }

function setup(answer: () => Promise<unknown> = async () => picked) {
    const own = fakeGuest(5, 1, answer)
    const other = fakeGuest(6, 2, answer)
    const win = fakeGuest(7, 1, answer, "window")
    const table: Record<number, WebContents> = { 5: own.wc, 6: other.wc, 7: win.wc }
    return { own, other, win, h: pickHandlers((id) => table[id]) }
}

describe("pickHandlers.pick", () => {
    it("an id the sender does not host answers null and executes nothing", async () => {
        const { other, win, own, h } = setup()
        for (const id of [6, 7, 99, "5", 5.5, null]) expect(await h.pick(mine, id)).toBeNull()
        expect(other.calls).toEqual([])
        expect(win.calls).toEqual([])
        expect(own.calls).toEqual([])
    })

    it("runs the picker in the fixed isolated world, without a user gesture", async () => {
        const { own, h } = setup()
        expect(await h.pick(mine, 5)).toEqual(picked)
        expect(own.calls).toEqual([{ world: PICK_WORLD_ID, code: PICKER_CODE, gesture: false }])
        expect(PICK_WORLD_ID).not.toBe(0)
    })

    it("a result that is not a valid pick answers null", async () => {
        for (const bad of [{ selector: 1 }, "DDCOMMENT:{}", undefined, [picked], { ...picked, text: null }]) {
            const { h } = setup(async () => bad)
            expect(await h.pick(mine, 5)).toBeNull()
        }
    })

    it("cleans what it passes on", async () => {
        const { h } = setup(async () => ({ ...picked, text: "a\u001b[Zb\u0003" + "x".repeat(900) }))
        const r = (await h.pick(mine, 5))!
        expect(r.text.startsWith("a[Zb")).toBe(true)
        expect(r.text.length).toBe(120)
    })

    it("a rejected execution answers null", async () => {
        const { h } = setup(() => Promise.reject(new Error("frame gone")))
        expect(await h.pick(mine, 5)).toBeNull()
    })

    it("a navigation or a destroyed guest ends a pick that never settles", async () => {
        for (const ev of ["did-navigate", "destroyed", "render-process-gone"]) {
            const { own, h } = setup(() => new Promise(() => undefined))
            const p = h.pick(mine, 5)
            own.em.emit(ev, {})
            expect(await p).toBeNull()
            // The listeners it added are gone once the pick ends.
            expect(own.em.listenerCount(ev)).toBe(0)
        }
    })

    it("removes its end listeners after a normal pick too", async () => {
        const { own, h } = setup()
        await h.pick(mine, 5)
        for (const ev of ["did-navigate", "destroyed", "render-process-gone"]) expect(own.em.listenerCount(ev)).toBe(0)
    })
})

describe("pickHandlers.cancel", () => {
    it("runs the cancel script in the same world, only for an owned guest", async () => {
        const { own, other, h } = setup(async () => undefined)
        await h.cancel(mine, 6)
        expect(other.calls).toEqual([])
        await h.cancel(mine, 5)
        expect(own.calls).toEqual([{ world: PICK_WORLD_ID, code: PICK_CANCEL_CODE, gesture: false }])
    })

    it("swallows a failed cancel", async () => {
        const { h } = setup(() => Promise.reject(new Error("gone")))
        await expect(h.cancel(mine, 5)).resolves.toBeUndefined()
    })
})

// --- the picker script itself, in a vm realm with a stub DOM ------------------
// This stands in for the isolated world. It cannot prove isolation (only
// Electron can); it proves the script's own rules: trusted events only, one
// result, listeners and overlay gone afterwards, Escape and cancel answer null.

type Listener = (e: unknown) => void

function realm(proto?: object) {
    const listeners: { type: string; fn: Listener; capture: unknown }[] = []
    let overlayAttached = false
    const overlay = {
        style: {} as Record<string, string>,
        remove: () => void (overlayAttached = false)
    }
    const win: Record<string, unknown> = {
        addEventListener: (type: string, fn: Listener, capture: unknown) => listeners.push({ type, fn, capture }),
        removeEventListener: (type: string, fn: Listener) => {
            const i = listeners.findIndex((l) => l.type === type && l.fn === fn)
            if (i >= 0) listeners.splice(i, 1)
        },
        location: { href: "https://page.test/x" },
        document: {
            createElement: () => overlay,
            documentElement: { appendChild: () => void (overlayAttached = true) }
        }
    }
    win.window = win
    // DOM named properties (an element with an id) resolve through window's
    // prototype chain, never as an own property; `proto` stands in for that.
    if (proto) Object.setPrototypeOf(win, proto)
    const ctx = vm.createContext(win)
    const run = (code: string): unknown => vm.runInContext(code, ctx)
    const fire = (type: string, e: Record<string, unknown>): { prevented: boolean } => {
        const state = { prevented: false }
        const ev = {
            ...e,
            preventDefault: () => void (state.prevented = true),
            stopPropagation: () => undefined,
            stopImmediatePropagation: () => undefined
        }
        for (const l of listeners.filter((x) => x.type === type)) l.fn(ev)
        return state
    }
    return { run, fire, listeners, overlayAttached: () => overlayAttached }
}

function el(over: Record<string, unknown> = {}) {
    return {
        nodeType: 1,
        id: "",
        tagName: "BUTTON",
        className: "primary big",
        innerText: "  Save  ",
        parentNode: null,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
        ...over
    }
}

describe("PICKER_CODE", () => {
    it("ignores synthetic clicks and resolves once with the first trusted one", async () => {
        const r = realm()
        const p = r.run(PICKER_CODE) as Promise<unknown>
        expect(r.listeners.every((l) => l.capture === true)).toBe(true)
        expect(r.overlayAttached()).toBe(true)

        const synthetic = r.fire("click", { isTrusted: false, target: el({ id: "evil" }) })
        expect(synthetic.prevented).toBe(false)
        const real = r.fire("click", { isTrusted: true, target: el() })
        expect(real.prevented).toBe(true)
        expect(await p).toEqual({ selector: "button.primary", tag: "button", text: "Save", url: "https://page.test/x" })
        expect(r.listeners).toEqual([])
        expect(r.overlayAttached()).toBe(false)
        expect(r.run("typeof window.__ddPickCancel")).toBe("undefined")
    })

    it("a trusted Escape resolves null; a synthetic one does not", async () => {
        const r = realm()
        const p = r.run(PICKER_CODE) as Promise<unknown>
        r.fire("keydown", { isTrusted: false, key: "Escape" })
        r.fire("keydown", { isTrusted: true, key: "a" })
        expect(r.listeners.length).toBeGreaterThan(0)
        r.fire("keydown", { isTrusted: true, key: "Escape" })
        expect(await p).toBeNull()
        expect(r.listeners).toEqual([])
    })

    it("the cancel script resolves the pending pick with null", async () => {
        const r = realm()
        const p = r.run(PICKER_CODE) as Promise<unknown>
        r.run(PICK_CANCEL_CODE)
        expect(await p).toBeNull()
        expect(r.listeners).toEqual([])
        // Cancel with nothing pending is harmless.
        expect(() => r.run(PICK_CANCEL_CODE)).not.toThrow()
    })

    it("a second picker ends the first with null, so only one is ever listening", async () => {
        const r = realm()
        const first = r.run(PICKER_CODE) as Promise<unknown>
        const n = r.listeners.length
        const second = r.run(PICKER_CODE) as Promise<unknown>
        expect(await first).toBeNull()
        expect(r.listeners.length).toBe(n)
        r.fire("click", { isTrusted: true, target: el({ id: "ok" }) })
        expect(await second).toMatchObject({ selector: "#ok" })
    })

    it("a clobbered non-function global does not stop the picker", async () => {
        const r = realm()
        r.run("window.__ddPickCancel = { nodeType: 1 }")
        const p = r.run(PICKER_CODE) as Promise<unknown>
        r.fire("click", { isTrusted: true, target: el({ id: "ok" }) })
        expect(await p).toMatchObject({ selector: "#ok" })
    })

    it("a callable named property on window's prototype is never called", async () => {
        // N1: a legacy-callable <object id="__ddPickCancel"> can report typeof
        // "function". Calling it threw before any listener was installed.
        let called = 0
        const r = realm({
            __ddPickCancel: () => {
                called++
                throw new Error("named element")
            }
        })
        expect(() => r.run(PICK_CANCEL_CODE)).not.toThrow()
        const p = r.run(PICKER_CODE) as Promise<unknown>
        r.fire("click", { isTrusted: true, target: el({ id: "ok" }) })
        expect(await p).toMatchObject({ selector: "#ok" })
        expect(called).toBe(0)
        // The world's own hook is removed, not left as an own undefined.
        expect(r.run('Object.prototype.hasOwnProperty.call(window, "__ddPickCancel")')).toBe(false)
    })
})
