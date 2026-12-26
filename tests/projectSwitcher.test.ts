import { describe, it, expect, vi } from "vitest"
import { projectSwitcherItems, viewOnOpenFromMission } from "../src/renderer/src/projectSwitcher"

const projects = [
    { id: "a", name: "alpha" },
    { id: "b", name: "beta", pinnedAt: 5 },
    { id: "c", name: "gamma" }
]

describe("projectSwitcherItems", () => {
    it("lists every project in the palette's order: pins, then most recent", () => {
        const items = projectSwitcherItems(projects, null, ["c", "a"], {
            open: () => undefined,
            openFolder: () => undefined,
            search: () => undefined
        })
        expect(items.slice(0, 3).map((i) => i.label)).toEqual(["beta", "gamma", "alpha"])
    })

    it("marks the project you are in and does not offer it as a switch", () => {
        const items = projectSwitcherItems(projects, "a", [], {
            open: () => undefined,
            openFolder: () => undefined,
            search: () => undefined
        })
        const active = items.find((i) => i.label?.includes("alpha"))
        expect(active).toEqual({ label: "● alpha", disabled: true })
        expect(items.filter((i) => i.label?.startsWith("●"))).toHaveLength(1)
    })

    it("opens the chosen project by id, and ends with the folder and search exits", () => {
        const open = vi.fn()
        const openFolder = vi.fn()
        const search = vi.fn()
        const items = projectSwitcherItems(projects, "a", [], { open, openFolder, search })
        items.find((i) => i.label === "gamma")?.onClick?.()
        expect(open).toHaveBeenCalledWith("c")
        const tail = items.slice(-3)
        expect(tail[0].separator).toBe(true)
        tail[1].onClick?.()
        tail[2].onClick?.()
        expect(openFolder).toHaveBeenCalledOnce()
        expect(search).toHaveBeenCalledOnce()
    })

    it("still offers the exits with no projects", () => {
        const items = projectSwitcherItems([], null, [], {
            open: () => undefined,
            openFolder: () => undefined,
            search: () => undefined
        })
        expect(items.map((i) => i.label ?? "-")).toEqual(["-", "Open folder… (Ctrl+O)", "Search everything… (Ctrl+K)"])
    })
})

describe("viewOnOpenFromMission", () => {
    it("leaves Mission for Terminal, since staying put looked like nothing happened", () => {
        expect(viewOnOpenFromMission("mission")).toBe("terminal")
    })

    it("keeps any other remembered view", () => {
        for (const v of ["terminal", "editor", "browser", "tasks"] as const) expect(viewOnOpenFromMission(v)).toBe(v)
    })
})
