import { describe, it, expect } from "vitest"
import { scopeCommands } from "../src/renderer/src/paletteScope"
import { runOffReason } from "../src/renderer/src/runProject"
import { useToasts } from "../src/renderer/src/toast"

const ids = (...list: string[]): { id: string }[] => list.map((id) => ({ id }))

describe("scopeCommands - first run's palette", () => {
    const all = ids(
        "view:mission",
        "new:shell",
        "new:claude",
        "layout:grid",
        "theme:slate",
        "theme:sumi",
        "style:modern",
        "zoom:reset",
        "act:search",
        "act:pending",
        "act:settings",
        "act:addproject",
        "act:shortcuts"
    )

    it("leaves the list alone once a project exists", () => {
        expect(scopeCommands(all, true)).toBe(all)
    })

    it("with no project, puts Open folder first and hides what cannot run", () => {
        expect(scopeCommands(all, false).map((c) => c.id)).toEqual([
            "act:addproject",
            "theme:slate",
            "theme:sumi",
            "style:modern",
            "zoom:reset",
            "act:settings",
            "act:shortcuts"
        ])
    })
})

describe("runOffReason", () => {
    it("does not describe a folder nobody opened", () => {
        expect(runOffReason(false, undefined)).toBe("Open a project first - Run starts its dev script.")
        expect(runOffReason(false, "missing")).toMatch(/^Open a project first/)
    })
    it("keeps the folder sentences for an open project", () => {
        expect(runOffReason(true, "missing")).toBe("This project's folder isn't there right now.")
        expect(runOffReason(true, "ok")).toMatch(/^Nothing to start/)
    })
})

describe("keyed toasts", () => {
    it("replace each other instead of stacking", () => {
        useToasts.setState({ toasts: [] })
        const t = useToasts.getState()
        t.push({ text: "unrelated" })
        t.push({ key: "no-project", text: "No project is open, so Terminal has nothing to show yet." })
        t.push({ key: "no-project", text: "No project is open, so Mission has nothing to show yet." })
        expect(useToasts.getState().toasts.map((x) => x.text)).toEqual([
            "unrelated",
            "No project is open, so Mission has nothing to show yet."
        ])
    })
})
