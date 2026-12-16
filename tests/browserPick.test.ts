import { describe, it, expect } from "vitest"
import { validatePick, PICK_CAP } from "../src/shared/browserPick"

const good = { selector: "div > a", tag: "a", text: "hello", url: "https://x.test/" }

describe("validatePick", () => {
    it("accepts a well-formed pick unchanged", () => {
        expect(validatePick({ ...good })).toEqual(good)
    })

    it("refuses anything that is not a plain object", () => {
        for (const bad of [null, undefined, "DDCOMMENT:{}", 1, true, [good], () => good]) {
            expect(validatePick(bad)).toBeNull()
        }
    })

    it("refuses non-string fields instead of coercing them", () => {
        expect(validatePick({ ...good, selector: { toString: () => "x" } })).toBeNull()
        expect(validatePick({ ...good, selector: ["x"] })).toBeNull()
        expect(validatePick({ ...good, text: 5 })).toBeNull()
        expect(validatePick({ ...good, url: null })).toBeNull()
        expect(validatePick({ selector: "x" })).toBeNull()
    })

    it("refuses a selector that cleans to nothing", () => {
        expect(validatePick({ ...good, selector: "" })).toBeNull()
        expect(validatePick({ ...good, selector: "\u001b\u0003‮ \n" })).toBeNull()
    })

    it("strips control, escape and bidi characters and keeps one line", () => {
        const r = validatePick({
            selector: "a\u001b[Zb\nc",
            tag: "a",
            text: "hi\r\n‮there\u0003\u001b[201~",
            url: "https://x.test/\u0007\u009b"
        })!
        expect(r.selector).toBe("a[Zb c")
        expect(r.text).toBe("hi there[201~")
        expect(r.url).toBe("https://x.test/")
    })

    it("caps every field", () => {
        const r = validatePick({
            selector: "s".repeat(5000),
            tag: "a",
            text: "t".repeat(5000),
            url: "https://x.test/" + "u".repeat(10_000)
        })!
        expect(r.selector.length).toBe(PICK_CAP.selector)
        expect(r.text.length).toBe(PICK_CAP.text)
        expect(r.url.length).toBe(PICK_CAP.url)
    })

    it("blanks a tag that is not a plain tag name", () => {
        expect(validatePick({ ...good, tag: "A><script>" })!.tag).toBe("")
        expect(validatePick({ ...good, tag: 7 })!.tag).toBe("")
        expect(validatePick({ ...good, tag: "my-el" })!.tag).toBe("my-el")
    })
})
