import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({ app: { getPath: () => "" } }))

import { windowStateFor } from "../src/main/windowState"

const normal = { x: 10, y: 20, width: 900, height: 600 }
const bounds = { x: 0, y: 0, width: 1920, height: 1040 }

describe("windowStateFor", () => {
    it("saves the zoom it is given, not one read off the page", () => {
        expect(windowStateFor({ maximized: false, normal, bounds }, 1.25).zoom).toBe(1.25)
    })
    it("clamps a zoom outside the steps", () => {
        expect(windowStateFor({ maximized: false, normal, bounds }, 3).zoom).toBe(1.5)
        expect(windowStateFor({ maximized: false, normal, bounds }, Number.NaN).zoom).toBe(1)
    })
    it("keeps the normal bounds of a maximized window", () => {
        expect(windowStateFor({ maximized: true, normal, bounds }, 1)).toEqual({ ...normal, maximized: true, zoom: 1 })
        expect(windowStateFor({ maximized: false, normal, bounds }, 1)).toEqual({ ...bounds, maximized: false, zoom: 1 })
    })
})
