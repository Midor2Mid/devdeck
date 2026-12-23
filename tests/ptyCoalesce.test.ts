import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { createCoalescer } from "../src/main/ptyCoalesce"

let out: [string, string][]
const mk = (o: { windowMs?: number; maxChars?: number } = {}): ReturnType<typeof createCoalescer> =>
    createCoalescer({ emit: (id, data) => out.push([id, data]), windowMs: 8, maxChars: 16, ...o })

describe("pty data coalescer", () => {
    beforeEach(() => {
        out = []
        vi.useFakeTimers()
    })
    afterEach(() => vi.useRealTimers())

    // Keystroke echo is one chunk after a quiet spell; it must not wait.
    it("sends the first chunk after a quiet spell at once", () => {
        const c = mk()
        c.push("a", "x")
        expect(out).toEqual([["a", "x"]])
    })

    it("joins chunks that arrive inside the window and sends them when it closes", () => {
        const c = mk()
        c.push("a", "1")
        c.push("a", "2")
        c.push("a", "3")
        expect(out).toEqual([["a", "1"]])
        vi.advanceTimersByTime(8)
        expect(out).toEqual([
            ["a", "1"],
            ["a", "23"]
        ])
    })

    it("keeps batching while output continues, and goes back to immediate once quiet", () => {
        const c = mk()
        c.push("a", "1")
        vi.advanceTimersByTime(4)
        c.push("a", "2")
        vi.advanceTimersByTime(4) // window closes: "2" goes, window re-arms
        c.push("a", "3")
        vi.advanceTimersByTime(8) // "3" goes
        vi.advanceTimersByTime(8) // nothing pending: idle again
        c.push("a", "4")
        expect(out.map((e) => e[1])).toEqual(["1", "2", "3", "4"])
    })

    it("preserves byte order per pane across every path", () => {
        const c = mk()
        const sent: string[] = []
        for (let i = 0; i < 200; i++) {
            const s = String(i % 10)
            sent.push(s)
            c.push("a", s)
            if (i % 7 === 0) vi.advanceTimersByTime(3)
            if (i % 31 === 0) c.flush("a")
        }
        c.flush("a")
        expect(out.map((e) => e[1]).join("")).toBe(sent.join(""))
    })

    it("sends early when the pending text reaches the cap", () => {
        const c = mk({ maxChars: 4 })
        c.push("a", "0")
        c.push("a", "12")
        expect(out.length).toBe(1)
        c.push("a", "34")
        expect(out).toEqual([
            ["a", "0"],
            ["a", "1234"]
        ])
    })

    it("keeps panes independent", () => {
        const c = mk()
        c.push("a", "a1")
        c.push("b", "b1")
        c.push("a", "a2")
        c.push("b", "b2")
        vi.advanceTimersByTime(8)
        expect(out).toEqual([
            ["a", "a1"],
            ["b", "b1"],
            ["a", "a2"],
            ["b", "b2"]
        ])
    })

    // The exit/kill/resize paths call flush first, so nothing a process
    // printed can arrive after the event that says it ended.
    it("flush sends what is pending now and nothing later", () => {
        const c = mk()
        c.push("a", "1")
        c.push("a", "last words")
        c.flush("a")
        expect(out.map((e) => e[1])).toEqual(["1", "last words"])
        vi.advanceTimersByTime(50)
        expect(out.length).toBe(2)
    })

    it("end forgets the pane, so a restart under the same id starts immediate", () => {
        const c = mk()
        c.push("a", "old")
        c.push("a", "tail")
        c.end("a")
        expect(out.map((e) => e[1])).toEqual(["old", "tail"])
        c.push("a", "new")
        expect(out.map((e) => e[1])).toEqual(["old", "tail", "new"])
    })

    it("reports the text it is still holding", () => {
        const c = mk()
        c.push("a", "1")
        expect(c.pending("a")).toBe("")
        c.push("a", "23")
        expect(c.pending("a")).toBe("23")
        c.flush("a")
        expect(c.pending("a")).toBe("")
    })

    it("ignores empty chunks", () => {
        const c = mk()
        c.push("a", "")
        expect(out).toEqual([])
    })

    it("endAll sends everything pending and stops every timer", () => {
        const c = mk()
        c.push("a", "1")
        c.push("a", "2")
        c.push("b", "1")
        c.push("b", "2")
        c.endAll()
        expect(out.length).toBe(4)
        expect(vi.getTimerCount()).toBe(0)
    })
})
