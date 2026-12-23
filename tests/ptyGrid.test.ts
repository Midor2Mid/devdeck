import { describe, it, expect, vi } from "vitest"
import { isUsableGrid, MIN_PTY_COLS, MIN_PTY_ROWS } from "../src/shared/ptyGrid"

describe("isUsableGrid", () => {
    // FitAddon's own floor (2 cols, 1 row) is what an unlaid-out pane box
    // proposes. Measured: Split right sent 180x40 -> 2x40 -> 90x40 and the 2x40
    // made ConPTY reflow a long prompt off its 40-row screen for good.
    it("refuses FitAddon's floor, the size an unlaid-out box produces", () => {
        expect(isUsableGrid(2, 40)).toBe(false)
        expect(isUsableGrid(90, 1)).toBe(false)
        expect(isUsableGrid(2, 1)).toBe(false)
    })

    it("accepts the smallest grid a real pane can have", () => {
        expect(isUsableGrid(MIN_PTY_COLS, MIN_PTY_ROWS)).toBe(true)
        expect(isUsableGrid(90, 40)).toBe(true)
    })

    it("refuses anything that is not a whole positive number", () => {
        for (const [c, r] of [
            [0, 0],
            [-5, 40],
            [NaN, 40],
            [80, Infinity],
            [80.5, 24],
            ["80", 24]
        ] as [unknown, unknown][]) {
            expect(isUsableGrid(c, r)).toBe(false)
        }
    })
})

// The pty layer is the one place every resize passes through - the desktop
// pane, a phone's "fit", a restore - so the floor is enforced there too.
const resizes: [number, number][] = []
const spawns: { cols?: number; rows?: number }[] = []
vi.mock("@lydell/node-pty", () => ({
    spawn: (_f: string, _a: string[], o: { cols?: number; rows?: number }): unknown => {
        spawns.push(o)
        const p = {
            cols: o.cols ?? 80,
            rows: o.rows ?? 24,
            onData: (): void => undefined,
            onExit: (): void => undefined,
            write: (): void => undefined,
            resize: (c: number, r: number): void => {
                resizes.push([c, r])
                p.cols = c
                p.rows = r
            },
            kill: (): void => undefined
        }
        return p
    }
}))

describe("pty layer never hands ConPTY a degenerate grid", () => {
    it("drops a resize below the floor and keeps the last real size", async () => {
        const pty = await import("../src/main/pty")
        pty.createPty({ id: "g-1", cols: 180, rows: 40 })
        pty.resizePty("g-1", 2, 40)
        pty.resizePty("g-1", 90, 1)
        pty.resizePty("g-1", 90, 40)
        expect(resizes).toEqual([[90, 40]])
        expect(pty.sizeOf("g-1")).toEqual({ cols: 90, rows: 40 })
        pty.killPty("g-1")
    })

    it("spawns at the default size rather than a degenerate one", async () => {
        const pty = await import("../src/main/pty")
        pty.createPty({ id: "g-2", cols: 2, rows: 40 })
        expect(spawns[spawns.length - 1]).toMatchObject({ cols: 80, rows: 24 })
        pty.killPty("g-2")
    })
})
