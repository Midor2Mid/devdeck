import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

/** The fake pty the mocked spawn hands back, with hooks to drive it. */
interface Fake {
    onDataCb?: (d: string) => void
    onExitCb?: (e: { exitCode: number }) => void
}
let fakes: Fake[] = []

vi.mock("@lydell/node-pty", () => ({
    spawn: (_f: string, _a: string[], o: { cols: number; rows: number }): unknown => {
        const f: Fake = {}
        fakes.push(f)
        return {
            cols: o.cols,
            rows: o.rows,
            onData: (cb: (d: string) => void): void => {
                f.onDataCb = cb
            },
            onExit: (cb: (e: { exitCode: number }) => void): void => {
                f.onExitCb = cb
            },
            write: (): void => undefined,
            resize: (): void => undefined,
            kill: (): void => undefined
        }
    }
}))

const pty = await import("../src/main/pty")

/** Everything ptyEvents says, in order, as compact strings. */
let events: string[] = []
const onData = (d: { id: string; data: string }): void => void events.push(`data:${d.id}:${d.data}`)
const onExit = (d: { id: string }): void => void events.push(`exit:${d.id}`)
const onResize = (d: { id: string; cols: number }): void => void events.push(`resize:${d.id}:${d.cols}`)

const ID = "b-1"
const live = (): Fake => fakes[fakes.length - 1]

describe("pty output is batched per pane without reordering anything", () => {
    beforeEach(() => {
        vi.useFakeTimers()
        fakes = []
        events = []
        ptyEventsOn()
        pty.createPty({ id: ID, cols: 80, rows: 24 })
    })
    afterEach(() => {
        pty.killPty(ID)
        pty.ptyEvents.off("data", onData)
        pty.ptyEvents.off("exit", onExit)
        pty.ptyEvents.off("resize", onResize)
        vi.useRealTimers()
    })
    function ptyEventsOn(): void {
        pty.ptyEvents.on("data", onData)
        pty.ptyEvents.on("exit", onExit)
        pty.ptyEvents.on("resize", onResize)
    }

    it("sends a burst as the first chunk plus one batch", () => {
        live().onDataCb?.("a")
        live().onDataCb?.("b")
        live().onDataCb?.("c")
        vi.advanceTimersByTime(10)
        expect(events).toEqual([`data:${ID}:a`, `data:${ID}:bc`])
    })

    // The ordering the batching must never break: a pane, a phone or the exit
    // record must see the last bytes BEFORE hearing the process ended.
    it("flushes pending output before the exit event", () => {
        live().onDataCb?.("a")
        live().onDataCb?.("last words")
        live().onExitCb?.({ exitCode: 3 })
        expect(events).toEqual([`data:${ID}:a`, `data:${ID}:last words`, `exit:${ID}`])
        vi.advanceTimersByTime(50)
        expect(events.length).toBe(3)
    })

    it("flushes pending output before a kill drops the session", () => {
        live().onDataCb?.("a")
        live().onDataCb?.("b")
        pty.killPty(ID)
        expect(events).toEqual([`data:${ID}:a`, `data:${ID}:b`])
    })

    it("flushes old-size output before the resize event", () => {
        live().onDataCb?.("a")
        live().onDataCb?.("at 80 cols")
        pty.resizePty(ID, 100, 24)
        expect(events).toEqual([`data:${ID}:a`, `data:${ID}:at 80 cols`, `resize:${ID}:100`])
    })

    // Replay + live stream together must equal the buffer exactly once: the
    // attaching listener is already subscribed, so the batched tail reaches it
    // live and must not also be in the replay.
    it("replays the buffer minus the tail still waiting to go out", () => {
        live().onDataCb?.("sent ")
        live().onDataCb?.("pending")
        expect(pty.getBuffer(ID)).toBe("sent pending")
        expect(pty.replayOf(ID)).toBe("sent ")
        vi.advanceTimersByTime(10)
        expect(pty.replayOf(ID)).toBe("sent pending")
    })

    // An inherit-cursor spawn emits ConPTY's ESC[6n live but never keeps it.
    // Split across chunks, the pending text then differs from the kept tail,
    // and a re-attach in that window replayed the tail AND got it live.
    it("a split inherit-cursor query never leaves a batch the buffer does not end with", () => {
        pty.killPty(ID)
        pty.createPty({ id: ID, cols: 80, rows: 24, inheritCursor: true })
        events = []
        live().onDataCb?.("\x1b[6")
        live().onDataCb?.("nPS> ")
        expect(pty.getBuffer(ID)).toBe("PS> ")
        expect(pty.replayOf(ID)).toBe("PS> ")
        expect(events).toEqual([`data:${ID}:\x1b[6`, `data:${ID}:nPS> `])
        live().onDataCb?.("ls")
        expect(pty.replayOf(ID)).toBe("PS> ")
    })

    it("a restart over a corpse starts with an immediate first chunk", () => {
        live().onDataCb?.("a")
        live().onDataCb?.("b")
        live().onExitCb?.({ exitCode: 0 })
        events = []
        pty.createPty({ id: ID, cols: 80, rows: 24 })
        live().onDataCb?.("fresh")
        expect(events).toEqual([`data:${ID}:fresh`])
    })
})
