import { describe, it, expect, afterEach } from "vitest"
import { useSettings, RECOMMENDED_COMMANDS } from "../src/renderer/src/settings"
import { DEFAULT_MODELS } from "../src/renderer/src/models"

/**
 * Item 15's migration contract: "Models you use" is additive, and retiring the
 * `claude-opus` starter reaches NEW installs only - an existing install's
 * preset is never rewritten or removed.
 */
function stubEnv(raw: unknown): void {
    const g = globalThis as unknown as { window: unknown; document: unknown }
    g.document = { documentElement: { style: { setProperty: (): void => undefined }, dataset: {} } }
    g.window = {
        api: {
            settings: { load: async (): Promise<unknown> => raw, save: (): void => undefined },
            server: { stop: async (): Promise<void> => undefined, start: async () => ({ ok: true }) },
            mcpsrv: { start: async (): Promise<void> => undefined, stop: async (): Promise<void> => undefined },
            triggers: { apply: (): void => undefined },
            netproxy: { apply: (): void => undefined }
        }
    }
}

afterEach(() => {
    const g = globalThis as unknown as { window?: unknown; document?: unknown }
    delete g.window
    delete g.document
})

const opus = {
    id: "claude-opus",
    name: "Claude Opus",
    command: "claude",
    resumeArgs: "--continue",
    badge: "OPUS",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    model: "claude-opus-4-8",
    modelEnv: "ANTHROPIC_MODEL",
    runMode: "agent",
    icon: "✦",
    category: "AI Agents"
}

describe("loading settings written before Models you use", () => {
    it("keeps an existing claude-opus preset exactly and offers its model at launch", async () => {
        stubEnv({ agents: [RECOMMENDED_COMMANDS[0], opus] })
        await useSettings.getState().load()
        const s = useSettings.getState()
        const kept = s.agents.find((a) => a.id === "claude-opus")
        expect(kept).toMatchObject({ name: "Claude Opus", badge: "OPUS", model: "claude-opus-4-8" })
        expect(s.models).toEqual([...DEFAULT_MODELS, "claude-opus-4-8"])
    })

    it("leaves a saved list alone", async () => {
        stubEnv({ agents: [opus], models: ["haiku"] })
        await useSettings.getState().load()
        expect(useSettings.getState().models).toEqual(["haiku"])
    })
})
