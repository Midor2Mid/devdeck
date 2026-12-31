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
    BEHIND_MAX,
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
    cancels: { droppedBytes: number; totalBytes: number; consumedKey: boolean }[]
} {
    const writes: string[] = []
    const cancels: { droppedBytes: number; totalBytes: number; consumedKey: boolean }[] = []
    const s = manual()
    const q = createWriteQueue({
        write: (d) => writes.push(d),
        schedule: s.schedule,
        onCancel: (c) => cancels.push(c)
    })
    return {
        writes,
        q,
        s,
        cancels,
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

        it("any other input cancels it and is CONSUMED, not written (Enter must not submit a truncation)", () => {
            // A keystroke, Enter, Esc, an arrow, a phone's {t:"input"} or a
            // remote decision answer all reach the queue the same way.
            for (const key of ["a", "\r", "\x1b[A", "1", "y\r", "\x1b", "\x1b[13u"]) {
                const { writes, q, s, cancels } = rig()
                q.write(bracket("k".repeat(CHUNK_MAX * 10)))
                const before = writes.length
                q.write(key)
                expect(writes.slice(before)).toEqual([PASTE_END])
                expect(s.pending()).toBe(0)
                expect(cancels.map((c) => c.consumedKey)).toEqual([true])
                // The paste is over: the NEXT key is written normally.
                q.write(key)
                expect(writes[writes.length - 1]).toBe(key)
            }
        })

        it("exactly \\x03 is written; \\x03 with anything else is consumed like a key", () => {
            const a = rig()
            a.q.write(bracket("k".repeat(CHUNK_MAX * 10)))
            a.q.write("\x03")
            expect(a.cancels[0].consumedKey).toBe(false)
            const b = rig()
            b.q.write(bracket("k".repeat(CHUNK_MAX * 10)))
            b.q.write("\x03\x03")
            expect(b.writes[b.writes.length - 1]).toBe(PASTE_END)
            expect(b.cancels[0].consumedKey).toBe(true)
        })

        it("does not write a second end marker if the paste already wrote its own", () => {
            const { writes, q, drain } = rig()
            q.write(bracket("e".repeat(CHUNK_MAX * 9)))
            drain()
            q.write("\x03")
            expect(writes.filter((w) => w === PASTE_END).length).toBe(1)
            expect(writes[writes.length - 1]).toBe("\x03")
        })

        it("a second paste during a drain only stops the first; it is consumed too", () => {
            const { q, s, drain, out, cancels } = rig()
            q.write(bracket("1".repeat(CHUNK_MAX * 10)))
            s.tick()
            q.write(bracket("B".repeat(CHUNK_MAX * 10)))
            drain()
            expect(out().includes("B")).toBe(false)
            expect(out().endsWith(PASTE_END)).toBe(true)
            expect(cancels.map((c) => c.consumedKey)).toEqual([true])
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
        const big = "r".repeat(DIRECT_MAX + 10)
        // Waits for the queue to say it is done: a fixed sleep lost to a busy machine.
        await new Promise<void>((done) => {
            const q = createWriteQueue({
                write: (d) => writes.push(d),
                onDrainChange: (draining) => {
                    if (!draining) done()
                }
            })
            q.write(big)
            expect(writes.join("").length).toBe(CHUNK_MAX)
        })
        expect(writes.join("")).toBe(big)
    })

    describe("an app-sent bracketed prompt with a trailing submit (diffai.ts pasteThenSubmit)", () => {
        // Reviewer repro (round-9-review-B-1 S1): ESC[200~ + 40,000 chars +
        // ESC[201~\r, one keystroke mid-drain, left the bracket OPEN.
        const shape = PASTE_START + "d".repeat(40_000) + PASTE_END + "\r"

        it("delivers whole, with the end marker and the submit as one final write", () => {
            const { writes, q, drain, out, cancels } = rig()
            q.write(shape)
            drain()
            expect(out()).toBe(shape)
            expect(writes[writes.length - 1]).toBe(PASTE_END + "\r")
            // The marker is never cut across two writes.
            expect(writes.filter((w) => w.includes("\x1b")).length).toBe(2)
            expect(cancels).toEqual([])
        })

        it("on a keystroke mid-drain: closes the bracket, drops the submit, consumes the key", () => {
            const { writes, q, s, out } = rig()
            q.write(shape)
            s.tick()
            q.write("x")
            expect(writes[writes.length - 1]).toBe(PASTE_END)
            expect(out().includes("x")).toBe(false)
            expect(out().includes("\r")).toBe(false)
            expect(out().split(PASTE_END).length - 1).toBe(1)
            expect(s.pending()).toBe(0)
        })

        it("also accepts CRLF / LF trailers", () => {
            for (const trailer of ["\r\n", "\n", "\r\r"]) {
                const { writes, q, drain } = rig()
                q.write(PASTE_START + "z".repeat(20_000) + PASTE_END + trailer)
                drain()
                expect(writes[writes.length - 1]).toBe(PASTE_END + trailer)
            }
        })

        it("a trailer that is not just CR/LF is an ordinary unbracketed write", () => {
            const { writes, q, s } = rig()
            q.write(PASTE_START + "z".repeat(20_000) + PASTE_END + "rm -rf x\r")
            q.write("k")
            // No marker invented for a shape we did not recognise.
            expect(writes).not.toContain(PASTE_END)
            expect(writes).not.toContain("k")
            expect(s.pending()).toBe(0)
        })
    })

    describe("onCancel reports what was dropped", () => {
        const u8 = (t: string): number => Buffer.byteLength(t, "utf8")

        it("bracketed: sent + marker + dropped == total; the dropped submit counts", () => {
            const { writes, q, s, cancels } = rig()
            const shape = PASTE_START + "\u00e9".repeat(30_000) + PASTE_END + "\r"
            q.write(shape)
            s.tick()
            s.tick()
            const sent = writes.join("")
            q.write("\x03")
            expect(cancels.length).toBe(1)
            expect(cancels[0].totalBytes).toBe(u8(shape))
            expect(u8(sent) + u8(PASTE_END) + cancels[0].droppedBytes).toBe(u8(shape))
        })

        it("unbracketed: sent + dropped == total", () => {
            const { writes, q, cancels } = rig()
            const t = "line\r".repeat(5000)
            q.write(t)
            const sent = writes.join("")
            q.write("a")
            expect(cancels).toEqual([{ droppedBytes: u8(t) - u8(sent), totalBytes: u8(t), consumedKey: true, inputKind: "key" }])
        })

        it("is not called when a paste finishes, on close, or for a report", () => {
            const a = rig()
            a.q.write("f".repeat(20_000))
            a.q.write("\x1b[I")
            a.drain()
            expect(a.cancels).toEqual([])
            const b = rig()
            b.q.write("f".repeat(20_000))
            b.q.close()
            expect(b.cancels).toEqual([])
        })

        it("a throwing onCancel does not stop the interrupt from being written", () => {
            const writes: string[] = []
            const q = createWriteQueue({
                write: (d) => writes.push(d),
                schedule: manual().schedule,
                onCancel: () => {
                    throw new Error("listener bug")
                }
            })
            q.write("g".repeat(20_000))
            expect(() => q.write("\x03")).not.toThrow()
            expect(writes[writes.length - 1]).toBe("\x03")
        })
    })

    it("caps the reports held behind a paste", () => {
        const { q, drain, out } = rig()
        q.write("h".repeat(20_000))
        for (let i = 0; i < BEHIND_MAX + 50; i++) q.write("\x1b[<35;1;1M")
        drain()
        expect(out().split("\x1b[<").length - 1).toBe(BEHIND_MAX)
    })

    it("at the cap, evicts the oldest MOUSE report so a reply a program waits for survives", () => {
        const { q, drain, out } = rig()
        q.write("h".repeat(20_000))
        q.write("\x1b[<35;1;1M") // oldest motion: evicted first
        q.write("\x1b[5;7R") // a CPR some program is waiting for
        for (let i = 0; i < BEHIND_MAX; i++) q.write(`\x1b[<35;${i + 2};1M`)
        q.write("\x1b[?1;2c") // a DA reply arriving after the cap
        drain()
        const o = out()
        expect(o.includes("\x1b[<35;1;1M")).toBe(false)
        expect(o.includes("\x1b[5;7R")).toBe(true)
        expect(o.includes("\x1b[?1;2c")).toBe(true)
        expect(o.split("\x1b[").length - 1).toBe(BEHIND_MAX)
        // Order of what is kept is preserved.
        expect(o.indexOf("\x1b[5;7R")).toBeLessThan(o.indexOf(`\x1b[<35;${BEHIND_MAX + 1};1M`))
        expect(o.endsWith("\x1b[?1;2c")).toBe(true)
    })

    describe("inputKind tells the renderer what was consumed", () => {
        const kindOf = (input: string): string | undefined => {
            const { q, cancels } = rig()
            q.write(bracket("k".repeat(CHUNK_MAX * 10)))
            q.write(input)
            return (cancels[0] as { inputKind?: string }).inputKind
        }
        it("a single key, control char or key escape sequence is a key", () => {
            for (const k of ["a", "\r", "\x03", "\x1b", "\x1b[A", "\x1b[1;5C", "\x1b[3~", "\x1bOP", "\x1bv", "\u00e9", "\u{1F600}"]) {
                expect(kindOf(k)).toBe("key")
            }
        })
        it("a bracketed or big write is a paste", () => {
            expect(kindOf(bracket("x"))).toBe("paste")
            expect(kindOf("p".repeat(DIRECT_MAX + 1))).toBe("paste")
        })
        it("anything else (an approval token, a reply, a short prompt) is other", () => {
            for (const k of ["y\r", "hello\r", "12", "\x03\x03"]) expect(kindOf(k)).toBe("other")
        })
    })

    describe("onDrainChange", () => {
        it("fires true when a paste starts and false when it finishes, is cancelled or closed", () => {
            const seen: boolean[] = []
            const s = manual()
            const q = createWriteQueue({ write: () => undefined, schedule: s.schedule, onDrainChange: (d) => seen.push(d) })
            q.write("x")
            expect(seen).toEqual([])
            q.write("a".repeat(DIRECT_MAX + 1))
            while (s.tick()) {
                /* crank */
            }
            q.write("b".repeat(DIRECT_MAX + 1))
            q.write("\x03")
            q.write("c".repeat(DIRECT_MAX + 1))
            q.close()
            expect(seen).toEqual([true, false, true, false, true, false])
        })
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
                "\x1b[O\x1b[I",
                "\x1b[0n",
                "\x1b[?997;1n",
                "\x1b[?12;40R",
                "\x1b[?12;40;1R",
                "\x1b[?0u"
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
