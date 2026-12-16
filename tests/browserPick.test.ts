import { describe, it, expect } from "vitest"
import { acceptPick, arm, disarm, PICK_PREFIX, type PickGate } from "../src/renderer/src/browserPick"

const msg = (nonce: unknown, over: Record<string, unknown> = {}): string =>
    PICK_PREFIX +
    JSON.stringify({ nonce, selector: "div > a", tag: "a", text: "hello", url: "https://x.test/", ...over })

describe("acceptPick", () => {
    it("accepts a pick carrying the activation's nonce, once", () => {
        const g = arm("n1")
        const r = acceptPick(g, msg("n1"))
        expect(r.picked).toEqual({ selector: "div > a", tag: "a", text: "hello", url: "https://x.test/" })
        // The same message again (a page replaying a captured pick) is refused.
        expect(acceptPick(r.gate, msg("n1")).picked).toBeNull()
    })

    it("refuses a pick while pick mode is off", () => {
        expect(acceptPick(disarm(), msg("n1")).picked).toBeNull()
        expect(acceptPick(disarm(arm("n1")), msg("n1")).picked).toBeNull()
    })

    it("refuses a forged pick with no or the wrong nonce, and stays armed", () => {
        const g = arm("n1")
        for (const bad of [undefined, "", "n2", 1, null]) {
            const r = acceptPick(g, msg(bad))
            expect(r.picked).toBeNull()
            expect(r.gate).toBe(g)
        }
        expect(acceptPick(g, PICK_PREFIX + "{not json").picked).toBeNull()
        expect(acceptPick(g, "DDCOMMENT:" + JSON.stringify({ selector: "x" })).picked).toBeNull()
        expect(acceptPick(g, msg("n1")).picked).not.toBeNull()
    })

    it("a new activation gets a fresh nonce; the old one no longer works", () => {
        const g2 = arm("n2")
        expect(acceptPick(g2, msg("n1")).picked).toBeNull()
        expect(acceptPick(g2, msg("n2")).picked).not.toBeNull()
    })

    it("treats every field as untrusted text: controls stripped, lengths capped, tag shape checked", () => {
        const g: PickGate = arm("n")
        const r = acceptPick(
            g,
            msg("n", {
                selector: "a\u001b[Zb\n" + "x".repeat(500),
                text: "hi\r\n\u202ethere" + "y".repeat(500),
                tag: "A><script>",
                url: "https://x.test/\u0007" + "z".repeat(900)
            })
        ).picked!
        expect(r.selector).not.toMatch(/[\u0000-\u001f]/)
        expect(r.selector.length).toBeLessThanOrEqual(200)
        expect(r.text).not.toMatch(/[\u0000-\u001f\u202e]/)
        expect(r.text.length).toBeLessThanOrEqual(120)
        expect(r.tag).toBe("")
        expect(r.url.length).toBeLessThanOrEqual(500)
        expect(r.url).not.toMatch(/\u0007/)
    })

    it("refuses a pick whose fields are not strings", () => {
        expect(acceptPick(arm("n"), msg("n", { selector: { a: 1 } })).picked).toBeNull()
        expect(acceptPick(arm("n"), msg("n", { selector: "" })).picked).toBeNull()
    })
})
