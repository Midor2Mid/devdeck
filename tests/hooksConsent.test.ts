import { describe, it, expect } from "vitest"
import { shouldAskHooksConsent, askHooksConsent, HOOKS_CONSENT } from "../src/renderer/src/hooksConsent"
import { enterAnswer, focusCancel } from "../src/renderer/src/confirm"

const off = { enabled: false }

describe("whether starting a pane asks", () => {
    it("asks for a Claude agent pane with the listener off, never asked", () => {
        expect(shouldAskHooksConsent({ isAgent: true, command: "claude", mcp: off, settingsLoaded: true })).toBe(true)
        expect(shouldAskHooksConsent({ isAgent: true, command: "claude --dangerously-skip-permissions", mcp: off, settingsLoaded: true })).toBe(true)
    })

    it("does not ask once it has been asked, whatever the answer was", () => {
        expect(shouldAskHooksConsent({ isAgent: true, command: "claude", mcp: { enabled: false, hooksAsked: true }, settingsLoaded: true })).toBe(false)
    })

    it("does not ask when the listener is already on", () => {
        expect(shouldAskHooksConsent({ isAgent: true, command: "claude", mcp: { enabled: true }, settingsLoaded: true })).toBe(false)
    })

    it("does not ask before settings have loaded, when mcp is only the defaults", () => {
        expect(shouldAskHooksConsent({ isAgent: true, command: "claude", mcp: off, settingsLoaded: false })).toBe(false)
    })

    it("does not ask for other agents or shell panes", () => {
        expect(shouldAskHooksConsent({ isAgent: true, command: "codex", mcp: off, settingsLoaded: true })).toBe(false)
        expect(shouldAskHooksConsent({ isAgent: false, command: "claude", mcp: off, settingsLoaded: true })).toBe(false)
        expect(shouldAskHooksConsent({ isAgent: true, command: undefined, mcp: off, settingsLoaded: true })).toBe(false)
    })
})

describe("asking", () => {
    it("turns the listener on, and only on a yes", async () => {
        const calls: string[] = []
        await askHooksConsent({
            confirm: async () => true,
            markAsked: () => calls.push("asked"),
            enable: async () => {
                calls.push("enable")
                return true
            }
        })
        expect(calls).toEqual(["enable"])
    })

    it("remembers 'Not now' and turns nothing on", async () => {
        const calls: string[] = []
        await askHooksConsent({
            confirm: async () => false,
            markAsked: () => calls.push("asked"),
            enable: async () => {
                calls.push("enable")
                return true
            }
        })
        expect(calls).toEqual(["asked"])
    })

    it("shows ONE dialog for panes that start together, and all of them wait on it", async () => {
        let shown = 0
        let answer: (ok: boolean) => void = () => undefined
        const deps = {
            confirm: (): Promise<boolean> => {
                shown++
                return new Promise<boolean>((r) => (answer = r))
            },
            markAsked: (): void => undefined,
            enable: async (): Promise<boolean> => true
        }
        const a = askHooksConsent(deps)
        const b = askHooksConsent(deps)
        expect(a).toBe(b)
        answer(true)
        await Promise.all([a, b])
        expect(shown).toBe(1)
    })

    it("never rejects, so a waiting pane always spawns", async () => {
        const calls: string[] = []
        await expect(
            askHooksConsent({
                confirm: async () => {
                    throw new Error("dialog torn down")
                },
                markAsked: () => calls.push("asked"),
                enable: async () => true
            })
        ).resolves.toBeUndefined()
        expect(calls).toEqual(["asked"])
    })

    it("says what it does, where, and how to undo it, with a Not now", () => {
        expect(HOOKS_CONSENT.message).toContain("127.0.0.1")
        expect(HOOKS_CONSENT.message).toContain("Nothing is written to your Claude settings")
        expect(HOOKS_CONSENT.message).toContain("Settings → MCP")
        expect(HOOKS_CONSENT.cancelLabel).toBe("Not now")
        expect(HOOKS_CONSENT.danger).toBeUndefined()
    })

    // Security review S2: the dialog can open by itself while the user is
    // typing into a terminal. Enter must not consent, and focus must start on
    // "Not now" so a reflexive Space cannot either.
    it("is not answered yes by a bare Enter, and focus starts on Not now", () => {
        expect(enterAnswer(HOOKS_CONSENT)).toBeNull()
        expect(focusCancel(HOOKS_CONSENT)).toBe(true)
    })

    it("leaves ordinary confirms as they were", () => {
        expect(enterAnswer({})).toBe(true)
        expect(focusCancel({})).toBe(false)
        expect(enterAnswer({ danger: true })).toBeNull()
    })
})
