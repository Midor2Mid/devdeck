import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

/**
 * pty.ts's input side: every write goes through the per-process queue
 * (main/ptyWriteQueue.ts), and exit/kill/restart drop what is still queued
 * instead of writing it into a dead or replacement process.
 */
interface Fake {
    onDataCb?: (d: string) => void
    onExitCb?: (e: { exitCode: number }) => void
    written: string[]
    /** Writes that reached the process after kill(): must stay empty. */
    late: string[]
    dead: boolean
}
let fakes: Fake[] = []

vi.mock("@lydell/node-pty", () => ({
    spawn: (): unknown => {
        const f: Fake = { written: [], late: [], dead: false }
        fakes.push(f)
        return {
            pid: 0,
            onData: (cb: (d: string) => void): void => {
                f.onDataCb = cb
            },
            onExit: (cb: (e: { exitCode: number }) => void): void => {
                f.onExitCb = cb
            },
            write: (d: string): void => {
                // Recorded, not thrown: a real conpty write after kill does not
                // reliably throw, so the queue must stop on close(), not on error.
                if (f.dead) f.late.push(d)
                else f.written.push(d)
            },
            resize: (): void => undefined,
            kill: (): void => {
                f.dead = true
            }
        }
    }
}))

const pty = await import("../src/main/pty")

const ID = "in-1"
const BIG = Array.from({ length: 30000 }, (_, i) => `${i}\n`).join("")
// Paced at PACE_MS per chunk, so a real-time drain of BIG would take ~14 s.
const drain = async (): Promise<void> => {
    vi.advanceTimersByTime(120_000)
}

describe("pty input", () => {
    beforeEach(() => {
        vi.useFakeTimers()
        pty.killPty(ID)
        fakes = []
    })
    afterEach(() => {
        pty.killPty(ID)
        vi.useRealTimers()
    })

    it("a small write is one synchronous proc.write", () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, "ls\r")
        expect(fakes[0].written).toEqual(["ls\r"])
    })

    it("a big paste arrives whole, paced, when nothing interrupts it", async () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, BIG)
        expect(fakes[0].written.join("").length).toBeLessThan(BIG.length)
        await drain()
        expect(fakes[0].written.join("")).toBe(BIG)
        expect(fakes[0].written.length).toBeGreaterThan(2)
    })

    it("Ctrl+C mid-paste closes the bracket and interrupts at once; the rest is never written", async () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, "\x1b[200~" + BIG + "\x1b[201~")
        vi.advanceTimersByTime(400)
        pty.writePty(ID, "\x03")
        expect(fakes[0].written.slice(-2)).toEqual(["\x1b[201~", "\x03"])
        const sent = fakes[0].written.join("")
        await drain()
        expect(fakes[0].written.join("")).toBe(sent)
        expect(sent.length).toBeLessThan(BIG.length / 2)
    })

    it("emits pasteCancelled with the dropped bytes when input cuts a paste short", () => {
        const seen: unknown[] = []
        const on = (e: unknown): void => {
            seen.push(e)
        }
        pty.ptyEvents.on("pasteCancelled", on)
        try {
            pty.createPty({ id: ID })
            const shape = "\x1b[200~" + BIG + "\x1b[201~\r"
            pty.writePty(ID, shape)
            const sent = fakes[0].written.join("")
            pty.writePty(ID, "\x03")
            expect(fakes[0].written.slice(-2)).toEqual(["\x1b[201~", "\x03"])
            expect(seen).toEqual([
                {
                    id: ID,
                    droppedBytes: shape.length - sent.length - "\x1b[201~".length,
                    totalBytes: shape.length,
                    consumedKey: false,
                    inputKind: "key"
                }
            ])
            // Exit and kill do not report a cancel.
            pty.writePty(ID, BIG)
            fakes[0].onExitCb?.({ exitCode: 0 })
            expect(seen.length).toBe(1)
        } finally {
            pty.ptyEvents.off("pasteCancelled", on)
        }
    })

    it("emits pasting true/false around a paced paste", async () => {
        const seen: unknown[] = []
        const on = (e: unknown): void => {
            seen.push(e)
        }
        pty.ptyEvents.on("pasting", on)
        try {
            pty.createPty({ id: ID })
            pty.writePty(ID, "small")
            expect(seen).toEqual([])
            pty.writePty(ID, BIG)
            expect(pty.isPasting(ID)).toBe(true)
            await drain()
            expect(pty.isPasting(ID)).toBe(false)
            expect(seen).toEqual([
                { id: ID, pasting: true },
                { id: ID, pasting: false }
            ])
        } finally {
            pty.ptyEvents.off("pasting", on)
        }
    })

    it("drops the rest of a paste when the process exits mid-drain", async () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, BIG)
        const sent = fakes[0].written.join("").length
        fakes[0].onExitCb?.({ exitCode: 0 })
        await drain()
        expect(fakes[0].written.join("").length).toBe(sent)
    })

    it("drops the rest of a paste on kill and never writes into the dead process", async () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, BIG)
        expect(() => pty.killPty(ID)).not.toThrow()
        await drain()
        expect(fakes[0].written.join("").length).toBeLessThan(BIG.length)
        expect(fakes[0].late).toEqual([])
    })

    it("a restart over a corpse never receives the old process's queued chunks", async () => {
        pty.createPty({ id: ID })
        pty.writePty(ID, BIG)
        fakes[0].onExitCb?.({ exitCode: 1 })
        pty.createPty({ id: ID })
        await drain()
        expect(fakes[1].written).toEqual([])
    })

    it("the initial command goes through the queue, after the first byte", () => {
        pty.createPty({ id: ID, initialCommand: "claude" })
        expect(fakes[0].written).toEqual([])
        fakes[0].onDataCb?.("PS> ")
        expect(fakes[0].written).toEqual(["claude\r"])
    })

    describe("validation (C15)", () => {
        it("ignores an unknown id without throwing", () => {
            expect(() => pty.writePty("nope", "x")).not.toThrow()
            expect(() => pty.onPtyInput({ id: "nope", data: "x" })).not.toThrow()
        })

        it("ignores non-string data and malformed payloads", () => {
            pty.createPty({ id: ID })
            for (const p of [
                null,
                undefined,
                "str",
                42,
                [],
                { id: ID },
                { id: ID, data: 7 },
                { id: ID, data: { toString: () => "rm -rf\r" } },
                { id: ID, data: ["a"] },
                { id: 1, data: "x" }
            ]) {
                expect(() => pty.onPtyInput(p)).not.toThrow()
            }
            expect(() => pty.writePty(ID, 5 as unknown as string)).not.toThrow()
            expect(fakes[0].written).toEqual([])
            pty.onPtyInput({ id: ID, data: "ok" })
            expect(fakes[0].written).toEqual(["ok"])
        })
    })
})
