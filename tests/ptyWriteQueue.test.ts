import { describe, it, expect } from "vitest"
import {
    createWriteQueue,
    nextChunkEnd,
    isTerminalReport,
    DIRECT_MAX,
    CHUNK_MAX,
    PACE_MS,
    PASTE_START,
    PASTE_END,
    type Schedule
} from "../src/main/ptyWriteQueue"

/**
 * A hand-cranked scheduler: `tick()` runs the one pending callback. Lets a test
 * stand between two chunks and do something there (type, kill, exit).
 */
function manual(): { schedule: Schedule; tick: () => boolean; pending: () => number; delays: number[] } {
    let q: (() => void)[] = []
    const delays: number[] = []
    return {
        schedule: (fn, ms) => {
            q.push(fn)
            delays.push(ms)
            return () => {
                q = q.filter((f) => f !== fn)
            }
        },
        tick: () => {
            const fn = q.shift()
            if (!fn) return false
            fn()
            return true
        },
        pending: () => q.length,
        delays
    }
}

function rig(): {
    writes: string[]
    q: ReturnType<typeof createWriteQueue>
    s: ReturnType<typeof manual>
    drain: () => void
    out: () => string
} {
    const writes: string[] = []
    const s = manual()
    const q = createWriteQueue({ write: (d) => writes.push(d), schedule: s.schedule })
    return {
        writes,
        q,
        s,
        drain: () => {
            while (s.tick()) {
                /* crank */
            }
        },
        out: () => writes.join("")
    }
}

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff
const bracket = (t: string): string => PASTE_START + t + PASTE_END

describe("ptyWriteQueue", () => {
    it("writes a small input synchronously in one call (typing latency unchanged)", () => {
        const { writes, q, s } = rig()
        q.write("a")
        expect(writes).toEqual(["a"])
        q.write("x".repeat(DIRECT_MAX))
        expect(writes).toEqual(["a", "x".repeat(DIRECT_MAX)])
        expect(s.pending()).toBe(0)
    })

    it("paces a large input: one chunk now, the rest PACE_MS apart", () => {
        const { writes, q, s, drain } = rig()
        const big = "y".repeat(DIRECT_MAX + 1)
        q.write(big)
        expect(writes.length).toBe(1)
        expect(writes[0].length).toBe(CHUNK_MAX)
        expect(s.pending()).toBe(1)
        expect(q.draining()).toBe(true)
        drain()
        expect(s.delays.every((d) => d === PACE_MS)).toBe(true)
        expect(writes.every((w) => w.length <= CHUNK_MAX)).toBe(true)
        expect(writes.join("")).toBe(big)
        expect(q.draining()).toBe(false)
    })

    for (const [name, input] of [
        ["1 byte", "z"],
        ["8192", "a".repeat(8192)],
        ["8193", "b".repeat(8193)],
        ["1 MB of numbered lines", Array.from({ length: 60000 }, (_, i) => `line ${i}\n`).join("").slice(0, 1024 * 1024)],
        ["astral-heavy", "\u{1F600}".repeat(9000) + "x" + "\u{10348}".repeat(5000)],
        ["astral at every chunk boundary", "a" + "\u{1F600}".repeat(10000)],
        ["a bracketed 100 KB paste", bracket("q".repeat(100_000))]
    ] as const) {
        it(`delivers ${name} exactly, never splitting a surrogate pair`, () => {
            const { writes, q, drain } = rig()
            q.write(input)
            drain()
            expect(writes.join("")).toBe(input)
            for (const w of writes) {
                expect(isHigh(w.charCodeAt(w.length - 1))).toBe(false)
                const c0 = w.charCodeAt(0)
                expect(c0 >= 0xdc00 && c0 <= 0xdfff).toBe(false)
            }
        })
    }

    it("writes a bracketed paste's end marker as its own write, never split", () => {
        const { writes, q, drain } = rig()
        q.write(bracket("m".repeat(CHUNK_MAX * 10 - 3)))
        drain()
        expect(writes[0].startsWith(PASTE_START)).toBe(true)
        expect(writes[writes.length - 1]).toBe(PASTE_END)
        expect(writes.filter((w) => w.includes("\x1b")).length).toBe(2)
    })

    describe("input cancels a draining paste", () => {
        it("Ctrl+C drops the unwritten rest, closes the bracket, then writes \\x03 at once", () => {
            const { writes, q, s, out } = rig()
            q.write(bracket("p".repeat(CHUNK_MAX * 20)))
            s.tick()
            const before = writes.length
            q.write("\x03")
            // Synchronous: no tick needed for the interrupt to land.
            expect(writes.slice(before)).toEqual([PASTE_END, "\x03"])
            expect(s.pending()).toBe(0)
            expect(q.draining()).toBe(false)
            expect(out().split(PASTE_END).length - 1).toBe(1)
            expect(out().endsWith(PASTE_END + "\x03")).toBe(true)
            expect(out().length).toBeLessThan(CHUNK_MAX * 3 + 20)
        })

        it("an unbracketed paste is dropped with no marker written", () => {
            const { writes, q, s } = rig()
            q.write("u\r".repeat(CHUNK_MAX * 10))
            const before = writes.length
            q.write("\x03")
            expect(writes.slice(before)).toEqual(["\x03"])
            expect(s.pending()).toBe(0)
        })

        it("an ordinary keystroke or a remote decision answer cancels it the same way", () => {
            for (const key of ["a", "\x1b[A", "1", "y\r", "\x1b"]) {
                const { writes, q, s } = rig()
                q.write(bracket("k".repeat(CHUNK_MAX * 10)))
                q.write(key)
                expect(writes.slice(-2)).toEqual([PASTE_END, key])
                expect(s.pending()).toBe(0)
            }
        })

        it("does not write a second end marker if the paste already wrote its own", () => {
            const { writes, q, drain } = rig()
            q.write(bracket("e".repeat(CHUNK_MAX * 9)))
            drain()
            q.write("\x03")
            expect(writes.filter((w) => w === PASTE_END).length).toBe(1)
            expect(writes[writes.length - 1]).toBe("\x03")
        })

        it("a new paste replaces the draining one", () => {
            const { q, s, drain, out } = rig()
            q.write(bracket("1".repeat(CHUNK_MAX * 10)))
            s.tick()
            const second = bracket("2".repeat(CHUNK_MAX * 10))
            q.write(second)
            drain()
            expect(out().endsWith(second)).toBe(true)
            expect(out().split(PASTE_END).length - 1).toBe(2)
        })

        it("terminal reports do NOT cancel; they wait behind the paste in order", () => {
            const { writes, q, s, drain, out } = rig()
            const paste = bracket("r".repeat(CHUNK_MAX * 10))
            q.write(paste)
            q.write("\x1b[O")
            q.write("\x1b[12;40R")
            expect(writes.join("").includes("\x1b[O")).toBe(false)
            expect(s.pending()).toBe(1)
            drain()
            expect(out()).toBe(paste + "\x1b[O" + "\x1b[12;40R")
        })

        it("cancelling releases queued reports before the new input", () => {
            const { writes, q } = rig()
            q.write(bracket("r".repeat(CHUNK_MAX * 10)))
            q.write("\x1b[I")
            q.write("\x03")
            expect(writes.slice(-3)).toEqual([PASTE_END, "\x1b[I", "\x03"])
        })
    })

    it("drops the rest, writes no marker and leaves no timer when closed mid-drain", () => {
        const { writes, q, s } = rig()
        q.write(bracket("c".repeat(CHUNK_MAX * 10)))
        s.tick()
        const sent = writes.join("")
        q.close()
        expect(s.pending()).toBe(0)
        expect(() => q.write("late")).not.toThrow()
        expect(writes.join("")).toBe(sent)
        expect(sent.includes(PASTE_END)).toBe(false)
    })

    it("stops (no throw, no timer) when the sink throws mid-drain", () => {
        const s = manual()
        let n = 0
        const q = createWriteQueue({
            write: () => {
                if (++n === 2) throw new Error("EPIPE")
            },
            schedule: s.schedule
        })
        q.write("d".repeat(CHUNK_MAX * 10))
        expect(() => {
            while (s.tick()) {
                /* crank */
            }
        }).not.toThrow()
        expect(n).toBe(2)
        expect(s.pending()).toBe(0)
        expect(() => q.write("x")).not.toThrow()
        expect(n).toBe(2)
    })

    it("swallows a throw from a direct small write", () => {
        const q = createWriteQueue({
            write: () => {
                throw new Error("dead")
            }
        })
        expect(() => q.write("x")).not.toThrow()
    })

    it("ignores non-string and empty input", () => {
        const { writes, q } = rig()
        q.write("" as string)
        q.write(42 as unknown as string)
        q.write(undefined as unknown as string)
        expect(writes).toEqual([])
    })

    it("works with the default scheduler (real timers)", async () => {
        const writes: string[] = []
        const q = createWriteQueue({ write: (d) => writes.push(d) })
        const big = "r".repeat(DIRECT_MAX + 10)
        q.write(big)
        expect(writes.join("").length).toBe(CHUNK_MAX)
        await new Promise((r) => setTimeout(r, PACE_MS * 10 + 200))
        expect(writes.join("")).toBe(big)
    })

    describe("isTerminalReport", () => {
        it("recognises what xterm sends by itself", () => {
            for (const r of [
                "\x1b[I",
                "\x1b[O",
                "\x1b[24;80R",
                "\x1b[?1;2c",
                "\x1b[>0;276;0c",
                "\x1b[?2004;1$y",
                "\x1b[8;24;80t",
                "\x1b[<0;10;5M",
                "\x1b[<0;10;5m",
                "\x1b]11;rgb:0000/0000/0000\x1b\\",
                "\x1b]10;rgb:ffff/ffff/ffff\x07",
                "\x1bP1$r0m\x1b\\",
                "\x1b[O\x1b[I"
            ]) {
                expect(isTerminalReport(r)).toBe(true)
            }
        })
        it("does not treat keys as reports", () => {
            for (const k of ["\x03", "a", "\r", "\x1b", "\x1b[A", "\x1b[1;5C", "\x1bv", "\x1b[3~", "1", "\x1b[I" + "x"]) {
                expect(isTerminalReport(k)).toBe(false)
            }
        })
    })

    describe("nextChunkEnd", () => {
        it("backs off one unit instead of splitting a surrogate pair", () => {
            const s = "a".repeat(CHUNK_MAX - 1) + "\u{1F600}"
            expect(nextChunkEnd(s, 0)).toBe(CHUNK_MAX - 1)
        })
        it("returns the string end when the rest fits", () => {
            expect(nextChunkEnd("abc", 1)).toBe(3)
        })
    })
})
