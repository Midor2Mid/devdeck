import { describe, it, expect } from "vitest"
import { maskToken, maskTokenInUrl } from "../src/renderer/src/tokenMask"

// B9: the pairing token is hidden in Settings until asked for.
describe("maskToken", () => {
    const tok = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_xyz9"

    it("hides all but the last four characters", () => {
        const m = maskToken(tok)
        expect(m.endsWith("xyz9")).toBe(true)
        expect(m).not.toContain(tok.slice(0, -4))
        expect(m.startsWith("•")).toBe(true)
    })

    it("shows nothing for no token", () => {
        expect(maskToken("")).toBe("")
    })

    it("masks the token inside a connect link and nothing else", () => {
        const url = `https://100.64.1.2:8787/?token=${tok}`
        const m = maskTokenInUrl(url)
        expect(m).not.toContain(tok)
        expect(m.startsWith("https://100.64.1.2:8787/?token=")).toBe(true)
        expect(m.endsWith("xyz9")).toBe(true)
    })

    it("masks a token that is not the first parameter, and leaves the rest", () => {
        expect(maskTokenInUrl(`https://x.devtunnels.ms/?a=1&token=${tok}&b=2`)).toBe(
            `https://x.devtunnels.ms/?a=1&token=${maskToken(tok)}&b=2`
        )
    })

    it("returns a link with no token unchanged", () => {
        expect(maskTokenInUrl("http://192.168.1.5:8787/")).toBe("http://192.168.1.5:8787/")
    })
})
