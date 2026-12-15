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
            normalizeIdeasSettings({ enabled: false, includeWeb: "yes", includeConversations: false, model: "opus" })
        ).toEqual({ enabled: false, includeConversations: false, includeWeb: true, model: "opus" })
    })
    it("does not hand out the shared defaults object", () => {
        expect(normalizeIdeasSettings(undefined)).not.toBe(IDEAS_DEFAULTS)
    })
})
