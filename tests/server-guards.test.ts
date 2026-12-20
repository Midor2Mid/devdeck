import { describe, it, expect } from "vitest"
import { tokenOk } from "../src/main/guards"

describe("tokenOk (constant-time remote auth)", () => {
    const secret = "a".repeat(48)
    it("accepts the exact token", () => {
        expect(tokenOk(secret, secret)).toBe(true)
    })
    it("rejects wrong, partial, and superstring tokens", () => {
        expect(tokenOk("b".repeat(48), secret)).toBe(false)
        expect(tokenOk(secret.slice(0, 47), secret)).toBe(false)
        expect(tokenOk(secret + "a", secret)).toBe(false)
    })
    it("rejects missing/empty tokens, and never matches an empty secret", () => {
        expect(tokenOk(null, secret)).toBe(false)
        expect(tokenOk(undefined, secret)).toBe(false)
        expect(tokenOk("", secret)).toBe(false)
        expect(tokenOk("", "")).toBe(false)
        expect(tokenOk("anything", "")).toBe(false)
    })
})
