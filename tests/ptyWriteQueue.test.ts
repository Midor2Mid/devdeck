import { describe, it, expect } from "vitest"
import {
    createWriteQueue,
    nextChunkEnd,
    DIRECT_MAX,
    CHUNK_MAX,
    type Schedule
} from "../src/main/ptyWriteQueue"

/**
 * A hand-cranked scheduler: `tick()` runs the one pending callback. Lets a test
 * stand between two chunks and do something there (type, kill, exit).
 */
function manual(): { schedule: Schedule; tick: () => boolean; pending: () => number } {
    let q: (() => void)[] = []
    return {
        schedule: (fn) => {
            q.push(fn)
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
        pending: () => q.length
    }
}

function rig(): {
    writes: string[]
    q: ReturnType<typeof createWriteQueue>
    s: ReturnType<typeof manual>
    drain: () => void
} {
    const writes: string[] = []
    const s = manual()
    const q = createWriteQueue({ write: (d) => writes.push(d), schedule: s.schedule })
    return { writes, q, s, drain: () => { while (s.tick()) { /* crank */ } } }
}

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff

describe("ptyWriteQueue", () => {
    it("writes a small input synchronously in one call (typing latency unchanged)", () => {
        const { writes, q, s } = rig()
        q.write("a")
        expect(writes).toEqual(["a"])
        q.write("x".repeat(DIRECT_MAX))
        expect(writes).toEqual(["a", "x".repeat(DIRECT_MAX)])
        expect(s.pending()).toBe(0)
    })

    it("splits a large input into chunks with a yield between each", () => {
        const { writes, q, s } = rig()
        const big = "y".repeat(DIRECT_MAX + 1)
        q.write(big)
        // First chunk goes at once; the rest waits for the scheduler.
        expect(writes.length).toBe(1)
        expect(writes[0].length).toBeLessThanOrEqual(CHUNK_MAX)
        expect(s.pending()).toBe(1)
        while (s.tick()) {
            /* crank */
        }
        expect(writes.every((w) => w.length <= CHUNK_MAX)).toBe(true)
        expect(writes.join("")).toBe(big)
    })

    for (const [name, input] of [
        ["1 byte", "z"],
        ["8192", "a".repeat(8192)],
        ["8193", "b".repeat(8193)],
        ["1 MB of numbered lines", Array.from({ length: 60000 }, (_, i) => `line ${i}\n`).join("").slice(0, 1024 * 1024)],
        ["astral-heavy", "\u{1F600}".repeat(9000) + "x" + "\u{10348}".repeat(5000)],
        ["astral at every chunk boundary", "a" + "\u{1F600}".repeat(10000)]
    ] as const) {
        it(`delivers ${name} exactly, never splitting a surrogate pair`, () => {
            const { writes, q, drain } = rig()
            q.write(input)
            drain()
            expect(writes.join("")).toBe(input)
            for (const w of writes) {
                // No chunk may end on a high surrogate or start on a low one.
                expect(isHigh(w.charCodeAt(w.length - 1))).toBe(false)
                const c0 = w.charCodeAt(0)
                expect(c0 >= 0xdc00 && c0 <= 0xdfff).toBe(false)
            }
        })
    }

    it("queues a keystroke typed during a drain AFTER the paste, not interleaved", () => {
        const { writes, q, s, drain } = rig()
        const big = "p".repeat(CHUNK_MAX * 4)
        q.write(big)
        s.tick()
        q.write("\x03")
        // Not written synchronously while the paste is still draining.
        expect(writes.join("").includes("\x03")).toBe(false)
        // One drain loop, not a second one started by the new write.
        expect(s.pending()).toBe(1)
        drain()
        expect(writes.join("")).toBe(big + "\x03")
    })

    it("preserves order across several large writes and small ones", () => {
        const { writes, q, drain } = rig()
        const a = "A".repeat(10000)
        const b = "B".repeat(20000)
        q.write(a)
        q.write("k")
        q.write(b)
        q.write("j")
        drain()
        expect(writes.join("")).toBe(a + "k" + b + "j")
        // After draining, small writes are synchronous again.
        q.write("s")
        expect(writes[writes.length - 1]).toBe("s")
    })

    it("drops the rest silently and leaves no timer when closed mid-drain", () => {
        const { writes, q, s } = rig()
        q.write("c".repeat(CHUNK_MAX * 10))
        s.tick()
        const sent = writes.join("").length
        q.close()
        expect(s.pending()).toBe(0)
        expect(() => q.write("late")).not.toThrow()
        expect(writes.join("").length).toBe(sent)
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
        q.write("d".repeat(CHUNK_MAX * 5))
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

    it("works with the default scheduler (real yield)", async () => {
        const writes: string[] = []
        const q = createWriteQueue({ write: (d) => writes.push(d) })
        const big = "r".repeat(100_000)
        q.write(big)
        expect(writes.join("").length).toBeLessThan(big.length)
        await new Promise((r) => setTimeout(r, 50))
        expect(writes.join("")).toBe(big)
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
