import { describe, it, expect } from "vitest"
import { chunksBySize, noteResize, trimSizeLog, windowsBuildOf } from "../src/shared/ptySizeLog"
import { serializeBuffer } from "../src/renderer/src/serializeBuffer"

describe("size log (audit2 TERMINAL-6)", () => {
    it("records a resize at the buffer offset it happened at", () => {
        expect(noteResize([{ at: 0, cols: 80, rows: 24 }], 10, 40, 12)).toEqual([
            { at: 0, cols: 80, rows: 24 },
            { at: 10, cols: 40, rows: 12 }
        ])
    })

    it("collapses resizes with no output between them, and drops no-op ones", () => {
        let log = noteResize([{ at: 0, cols: 80, rows: 24 }], 5, 60, 20)
        log = noteResize(log, 5, 50, 20)
        log = noteResize(log, 5, 50, 20)
        expect(log).toEqual([
            { at: 0, cols: 80, rows: 24 },
            { at: 5, cols: 50, rows: 20 }
        ])
        // Back to the size before, with nothing printed in between: one mark.
        expect(noteResize(log, 5, 80, 24)).toEqual([{ at: 0, cols: 80, rows: 24 }])
    })

    it("shifts marks when the buffer's head is trimmed, keeping the size the oldest bytes had", () => {
        const log = [
            { at: 0, cols: 80, rows: 24 },
            { at: 100, cols: 40, rows: 10 },
            { at: 300, cols: 120, rows: 30 }
        ]
        expect(trimSizeLog(log, 150)).toEqual([
            { at: 0, cols: 40, rows: 10 },
            { at: 150, cols: 120, rows: 30 }
        ])
        expect(trimSizeLog(log, 0)).toEqual(log)
    })

    it("cuts the buffer at the marks, with the fallback before the first one", () => {
        expect(chunksBySize("abcdef", [{ at: 2, cols: 10, rows: 5 }], { cols: 80, rows: 24 })).toEqual([
            { data: "ab", cols: 80, rows: 24 },
            { data: "cdef", cols: 10, rows: 5 }
        ])
        expect(chunksBySize("abc", undefined, { cols: 80, rows: 24 })).toEqual([{ data: "abc", cols: 80, rows: 24 }])
        // A mark past the end (a stale log) is ignored rather than cutting nothing.
        expect(chunksBySize("abc", [{ at: 9, cols: 1, rows: 1 }], { cols: 80, rows: 24 })).toHaveLength(1)
    })

    it("reads the Windows build from getSystemVersion, and nothing elsewhere", () => {
        expect(windowsBuildOf("win32", "10.0.22621")).toBe(22621)
        expect(windowsBuildOf("darwin", "14.1.0")).toBeUndefined()
        expect(windowsBuildOf("win32", "")).toBeUndefined()
        expect(windowsBuildOf("win32", "garbage")).toBeUndefined()
    })
})

/**
 * A ConPTY-style repaint: home, then one line per row of the size it was
 * painted at, each erased to the end, then the cursor parked on the prompt.
 */
function repaint(lines: string[], rows: number): string {
    const body: string[] = []
    for (let r = 0; r < rows; r++) body.push((lines[r] ?? "") + "\x1b[K")
    return "\x1b[H" + body.join("\r\n") + `\x1b[${lines.length};${(lines[lines.length - 1] ?? "").length + 1}H`
}

describe("serializeBuffer follows the size log", () => {
    const screen = ["PS C:\\> echo BOTTOM", "BOTTOM", "PS C:\\> "]
    // Printed at 80x40, then the pane went to 80x10 and ConPTY repainted.
    const first = repaint(screen, 40)
    const second = repaint(screen, 10)
    const buffer = first + second
    const count = (s: string): number => (s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").match(/echo BOTTOM/g) ?? []).length

    it("control: parsed whole at the final size, the taller repaint scrolls a copy into scrollback", async () => {
        expect(count(await serializeBuffer(buffer, 80, 10))).toBeGreaterThan(1)
    })

    it("parsed in its size pieces, the line appears once", async () => {
        const sizes = [
            { at: 0, cols: 80, rows: 40 },
            { at: first.length, cols: 80, rows: 10 }
        ]
        expect(count(await serializeBuffer(buffer, 80, 10, sizes))).toBe(1)
    })
})
