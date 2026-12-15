import { describe, it, expect } from "vitest"
import { cleanLine, cleanText, cleanTitle } from "../src/shared/safeText"

describe("safeText joiners", () => {
    it("keeps ZWJ in an emoji sequence", () => {
        const family = "\u{1F468}‍\u{1F469}‍\u{1F467}"
        expect(cleanLine(`Plan ${family} trip`)).toBe(`Plan ${family} trip`)
        expect(cleanTitle(`Plan ${family} trip`)).toBe(`Plan ${family} trip`)
    })

    it("keeps ZWNJ in Persian text", () => {
        const persian = "می‌خواهم"
        expect(cleanText(persian)).toBe(persian)
    })

    it("still strips bidi controls, other zero-width characters and the soft hyphen", () => {
        expect(cleanText("a‮b⁦c​d﻿e­f⁠g")).toBe("abcdefg")
    })
})
