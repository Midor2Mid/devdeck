import { describe, it, expect } from "vitest"
import { createKeyInputSink, encodeKeys, keyEventFor, needsKeyEvents, piecesOf, PIECE_MAX } from "../src/main/psKeyInput"

/** A manual scheduler: `tick()` runs the one pending callback. */
function manual() {
    let pending: (() => void) | null = null
    return {
        schedule: (fn: () => void) => {
            pending = fn
            return () => {
                if (pending === fn) pending = null
            }
        },
        tick: () => {
            const fn = pending
            pending = null
            fn?.()
        },
        pending: () => pending !== null
    }
}

describe("psKeyInput encoding", () => {
    it("sends a character as one key-down event", () => {
        expect(keyEventFor(0x250c)).toBe("\x1b[;;9484;1_")
    })

    it("leaves ASCII, CJK above U+7FFF and surrogate pairs as text", () => {
        expect(needsKeyEvents("ls -la\r\x1b[A")).toBe(false)
        expect(encodeKeys("a😀龍")).toEqual(["a", "😀", "龍"])
        expect(needsKeyEvents("龍😀")).toBe(false)
    })

    it("encodes U+0080..U+7FFF, including CJK below the cap", () => {
        expect(encodeKeys("┌é中")).toEqual(["\x1b[;;9484;1_", "\x1b[;;233;1_", "\x1b[;;20013;1_"])
        expect(needsKeyEvents("x→")).toBe(true)
    })

    it("keeps Alt+char (ESC then the character) as text", () => {
        expect(encodeKeys("\x1bé")).toEqual(["\x1b", "é"])
    })

    it("cuts pieces only between units and within PIECE_MAX", () => {
        const units = encodeKeys("┌".repeat(100))
        const pieces = piecesOf(units)
        expect(pieces.join("")).toBe(units.join(""))
        for (const p of pieces) {
            expect(p.length).toBeLessThanOrEqual(PIECE_MAX)
            expect(p.startsWith("\x1b[")).toBe(true)
            expect(p.endsWith("_")).toBe(true)
        }
    })
})

describe("createKeyInputSink", () => {
    it("writes plain text at once and unchanged", () => {
        const out: string[] = []
        const s = createKeyInputSink((d) => out.push(d), manual().schedule)
        s.write("dir\r")
        s.write("x")
        expect(out).toEqual(["dir\r", "x"])
    })

    it("paces a long encoded write one piece per tick", () => {
        const out: string[] = []
        const m = manual()
        const s = createKeyInputSink((d) => out.push(d), m.schedule)
        const text = "┌─┐".repeat(40)
        s.write(text)
        expect(out).toHaveLength(1)
        while (m.pending()) m.tick()
        expect(out.join("")).toBe(encodeKeys(text).join(""))
        expect(out.length).toBeGreaterThan(1)
        for (const p of out) expect(p.length).toBeLessThanOrEqual(PIECE_MAX)
    })

    it("holds encoded text one tick after any write, so the two are read apart", () => {
        const out: string[] = []
        const m = manual()
        const s = createKeyInputSink((d) => out.push(d), m.schedule)
        s.write("a".repeat(500))
        s.write("┌")
        expect(out).toEqual(["a".repeat(500)])
        m.tick()
        expect(out[1]).toBe("\x1b[;;9484;1_")
    })

    it("keeps order: plain text waits behind queued pieces", () => {
        const out: string[] = []
        const m = manual()
        const s = createKeyInputSink((d) => out.push(d), m.schedule)
        s.write("┌".repeat(40))
        s.write("\r")
        while (m.pending()) m.tick()
        expect(out[out.length - 1]).toBe("\r")
        expect(out.join("")).toBe(encodeKeys("┌".repeat(40)).join("") + "\r")
    })

    it("lets Ctrl+C through at once, dropping the encoded backlog and the Enter after an owed bracket end", () => {
        const out: string[] = []
        const m = manual()
        const s = createKeyInputSink((d) => out.push(d), m.schedule)
        s.write("┌".repeat(200))
        s.write("\x1b[201~\r")
        s.write("\x03")
        expect(out.slice(1)).toEqual(["\x1b[201~", "\x03"])
        while (m.pending()) m.tick()
        expect(out).toHaveLength(3)
        s.write("x")
        expect(out[3]).toBe("x")
    })

    it("drops what is waiting on close, and after a throwing write", () => {
        const out: string[] = []
        const m = manual()
        const s = createKeyInputSink((d) => out.push(d), m.schedule)
        s.write("┌".repeat(40))
        s.close()
        m.tick()
        s.write("x")
        expect(out).toHaveLength(1)

        let calls = 0
        const t = createKeyInputSink(() => {
            calls++
            throw new Error("dead")
        }, m.schedule)
        t.write("┌".repeat(40))
        m.tick()
        t.write("x")
        expect(calls).toBe(1)
    })
})
