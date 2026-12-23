import { describe, it, expect } from "vitest"
import { closePrompt, installPrompt, waitingPrompt } from "../src/main/closePrompt"

// The Ctrl+W complaint (M2): main is the only process that can refuse a window
// close, and it had no idea whether anything was running. `closePrompt` is that
// decision extracted from the dialog, so it can be asserted without Electron.
describe("closePrompt", () => {
    it("does not ask when nothing is running", () => {
        expect(closePrompt([])).toBeNull()
    })

    it("names the count for one agent, in the singular", () => {
        const p = closePrompt(["claude"])
        expect(p?.message).toContain("1 agent")
        expect(p?.message).not.toContain("agents")
        expect(p?.detail).toContain("claude")
    })

    it("counts panes, not distinct agents", () => {
        // Two panes running Claude are two pieces of work in flight. Reporting
        // "1 agent" because the ids match would undercount what is being killed.
        const p = closePrompt(["claude", "claude", "codex"])
        expect(p?.message).toContain("3 agents")
        expect(p?.detail).toContain("claude")
        expect(p?.detail).toContain("codex")
    })

    it("puts Cancel first, so Enter and Esc (index 0) never stop an agent", () => {
        const p = closePrompt(["claude"])!
        expect(p.buttons[0]).toBe("Cancel")
        expect(p.actions[0]).toBe("cancel")
    })

    it("offers Keep running (minimize) between Cancel and Close anyway", () => {
        const p = closePrompt(["claude"])!
        expect(p.actions).toEqual(["cancel", "minimize", "close"])
        expect(p.buttons[1]).toMatch(/keep running/i)
        expect(p.buttons[1]).toMatch(/minimize/i)
        expect(p.buttons[2]).toMatch(/close/i)
        expect(p.buttons).toHaveLength(p.actions.length)
    })

    it("says plainly that updates, crashes and reboots still stop agents", () => {
        const d = closePrompt(["claude"])!.detail
        expect(d).toMatch(/update/)
        expect(d).toMatch(/crash/)
        expect(d).toMatch(/reboot/)
        expect(d).toMatch(/still stops/)
    })

    it("does not spell out every agent when there are many", () => {
        const p = closePrompt(["a", "b", "c", "d", "e"])
        expect(p?.message).toContain("5 agents")
        expect(p?.detail).toContain("a, b, c and 2 more")
    })
})

describe("installPrompt", () => {
    it("does not ask when nothing is running", () => {
        expect(installPrompt([])).toBeNull()
    })

    it("asks the same question as the close dialog", () => {
        expect(installPrompt(["claude", "codex"])!.message).toBe(closePrompt(["claude", "codex"])!.message)
    })

    it("puts Cancel first and the immediate restart last", () => {
        const p = installPrompt(["claude"])!
        expect(p.actions).toEqual(["cancel", "wait", "install"])
        expect(p.buttons[0]).toBe("Cancel")
        expect(p.buttons[1]).toBe("Install when agents are done")
        expect(p.buttons).toHaveLength(p.actions.length)
    })

    it("says the wait depends on the Stop signal and can be cancelled", () => {
        const d = installPrompt(["claude"])!.detail
        expect(d).toMatch(/Stop/)
        expect(d).toMatch(/cancel/i)
    })
})

describe("waitingPrompt", () => {
    it("defaults to keep waiting, the no-op", () => {
        const p = waitingPrompt(["claude"])
        expect(p.actions[0]).toBe("keep")
        expect(p.actions).toEqual(["keep", "stop", "install"])
        expect(p.detail).toContain("claude")
    })
})
