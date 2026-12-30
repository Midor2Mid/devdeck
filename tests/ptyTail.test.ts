import { describe, it, expect, beforeEach, vi } from "vitest"

interface Fake {
    onDataCb?: (d: string) => void
    onExitCb?: (e: { exitCode: number }) => void
}
let fakes: Fake[] = []

vi.mock("@lydell/node-pty", () => ({
    spawn: (): unknown => {
        const f: Fake = {}
        fakes.push(f)
        return {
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
const { cleanTail, appendTail, capTail } = await import("../src/shared/tail")

const ID = "t-tail"
const feed = (s: string): void => fakes[fakes.length - 1].onDataCb?.(s)
const exit = (code: number): void => fakes[fakes.length - 1].onExitCb?.({ exitCode: code })

describe("main keeps a readable tail per session", () => {
    beforeEach(() => {
        fakes = []
        pty.killAll()
        pty.createPty({ id: ID })
    })

    it("strips control noise across chunk boundaries", () => {
        feed("\x1b[32mDo you want to proceed?\x1b[0m\r\n")
        feed("❯ 1. Yes\r\n  2. No (esc)\r\n")
        expect(pty.getTail(ID, 3)).toBe("Do you want to proceed?\n❯ 1. Yes\n2. No (esc)")
    })

    it("strips an escape sequence split across two chunks", () => {
        feed("\x1b[3")
        feed("2mok\x1b[0m\r\n")
        expect(pty.getTail(ID, 1)).toBe("ok")
    })

    it("resets the tail on a restart over a corpse, instead of blending it with the dead process's text", () => {
        feed("old process output\r\n")
        exit(1) // process dies; the buffer (and, before the fix, the tail) survives as a corpse
        pty.createPty({ id: ID }) // restart over the corpse - a fresh live entry
        feed("new line\r\n")
        expect(pty.getTail(ID, 16)).toBe("new line")
    })

    it("keeps the tail's absolute stream end, past the cap, and restarts it with the tail", () => {
        for (let i = 0; i < 2000; i++) feed("line " + i + "\r\n")
        const w = pty.tailWindow(ID)
        expect(w.end).toBeGreaterThan(w.text.length)
        expect(w.text.endsWith("line 1999\n\n")).toBe(true)
        exit(1)
        pty.createPty({ id: ID })
        feed("x")
        expect(pty.tailWindow(ID)).toEqual({ text: "x", end: 1 })
    })

    it("returns an empty string for a session it has never seen", () => {
        expect(pty.getTail("nope", 16)).toBe("")
    })

    it("digests exactly the string getTail returns", () => {
        feed("hello\r\n")
        const a = pty.tailDigest(ID, 16)
        expect(a).toMatch(/^[0-9a-f]{64}$/)
        feed("world\r\n")
        expect(pty.tailDigest(ID, 16)).not.toBe(a)
    })

    it("does not grow without bound", () => {
        for (let i = 0; i < 500; i++) feed("line " + i + "\r\n")
        expect(pty.getTail(ID, 16).split("\n").length).toBe(16)
    })
})

describe("appendTail matches cleanTail", () => {
    const pieces = ["\x1b[32m", "ok", "\r\n", "\x1b]0;title\x07", "line two", "\x1b(B", "\x07\x00", "\t tab", "é❯", "\n"]
    it("gives the same capped text for any chunking", () => {
        let seed = 7
        const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n)
        for (let round = 0; round < 200; round++) {
            let eager = ""
            let lazy = ""
            const max = 50 + rnd(400)
            for (let i = 0; i < 60; i++) {
                const chunk = Array.from({ length: 1 + rnd(4) }, () => pieces[rnd(pieces.length)]).join("")
                eager = cleanTail(eager, chunk, max)
                lazy = appendTail(lazy, chunk, max, rnd(3) * 100)
                expect(capTail(lazy, max)).toBe(eager)
            }
        }
    })
})

describe("the kept buffer is capped where it is read", () => {
    const CAP = 256 * 1024
    beforeEach(() => {
        fakes = []
        pty.killAll()
        pty.createPty({ id: ID })
    })

    it("never hands out more than the cap, starting on a line, even inside the slack", () => {
        const line = "x".repeat(99) + "\n"
        for (let i = 0; i < 2700; i++) feed(line) // 270 KB: past the cap, inside the slack
        const buf = pty.getBuffer(ID)
        expect(buf.length).toBeLessThanOrEqual(CAP)
        expect(buf.startsWith("x".repeat(99) + "\n")).toBe(true)
        expect(pty.bufferOf(ID).buffer).toBe(buf)
    })

    it("stays bounded under a long flood of small chunks", () => {
        for (let i = 0; i < 20000; i++) feed("abcdefghi\n")
        expect(pty.getBuffer(ID).length).toBeLessThanOrEqual(CAP)
        expect(pty.getBuffer(ID).endsWith("abcdefghi\n")).toBe(true)
    })

    it("keeps the cap on a corpse", () => {
        for (let i = 0; i < 2700; i++) feed("y".repeat(99) + "\n")
        exit(0)
        expect(pty.bufferOf(ID).buffer.length).toBeLessThanOrEqual(CAP)
    })
})
