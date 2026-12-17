import { describe, it, expect } from "vitest"
import { IDEAS_DEFAULTS, normalizeIdeasSettings } from "../src/shared/ideas"

describe("normalizeIdeasSettings", () => {
    it("falls back to sonnet for an unknown model", () => {
        expect(normalizeIdeasSettings({ model: "gpt" }).model).toBe("sonnet")
    })
    it("returns the defaults for undefined, null and non-objects", () => {
        expect(normalizeIdeasSettings(undefined)).toEqual(IDEAS_DEFAULTS)
        expect(normalizeIdeasSettings(null)).toEqual(IDEAS_DEFAULTS)
        expect(normalizeIdeasSettings("x")).toEqual(IDEAS_DEFAULTS)
    })
    it("keeps valid values and repairs bad fields independently", () => {
        expect(
            normalizeIdeasSettings({ auto: true, includeWeb: "yes", includeConversations: false, model: "opus" })
        ).toEqual({ auto: true, includeConversations: false, includeWeb: true, model: "opus" })
    })
    it("defaults automatic runs to off", () => {
        expect(IDEAS_DEFAULTS.auto).toBe(false)
        expect(normalizeIdeasSettings({}).auto).toBe(false)
    })
    it("treats a legacy enabled:true as off: it cannot be told from the old default", () => {
        expect(normalizeIdeasSettings({ enabled: true, model: "opus" }).auto).toBe(false)
        expect(normalizeIdeasSettings({ enabled: false }).auto).toBe(false)
    })
    it("keeps an explicit auto choice", () => {
        expect(normalizeIdeasSettings({ auto: true }).auto).toBe(true)
        expect(normalizeIdeasSettings({ auto: "yes" }).auto).toBe(false)
    })
    it("does not hand out the shared defaults object", () => {
        expect(normalizeIdeasSettings(undefined)).not.toBe(IDEAS_DEFAULTS)
    })
})
