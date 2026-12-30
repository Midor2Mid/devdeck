import { describe, it, expect } from "vitest"
import { jumpTarget } from "../src/renderer/src/jumpTarget"
import { promptContext } from "../src/renderer/src/missionTail"
import { detectApprovalBlock } from "../src/shared/approval"
import { windowCut } from "../src/shared/tail"

describe("Ctrl+Shift+J target (UX pass 7, item 7)", () => {
    it("takes the deck's ranked wants first", () => {
        expect(jumpTarget(["b", "a"], [{ termId: "c", since: 1 }])).toBe("b")
    })
    it("falls back to a seen session that is still blocked, oldest first", () => {
        expect(
            jumpTarget([], [
                { termId: "late", since: 20 },
                { termId: "early", since: 10 }
            ])
        ).toBe("early")
    })
    it("is null when nothing at all waits, so the chord can say so", () => {
        expect(jumpTarget([], [])).toBeNull()
    })
})

describe("what the asking tile shows (UX pass 7, item 5)", () => {
    const ctx = (tail: string): string => {
        const b = detectApprovalBlock(tail)
        return b ? promptContext(b) : "(no prompt)"
    }
    it("is the lines above the question, not the Deny option, marked when cut", () => {
        const tail = [
            "Reading src/a.ts ...",
            "Planning",
            "Edit file src/a.ts",
            "Do you want to make this edit?",
            "1. Yes",
            "2. No, and tell Claude what to do differently (esc)"
        ].join("\n")
        expect(ctx(tail)).toBe("… Planning\nEdit file src/a.ts")
    })
    it("with no question, is the lines above THIS menu's option 1, not an earlier numbered list", () => {
        const tail = [
            "Plan:",
            "1. Refactor the parser",
            "2. Add tests",
            "Bash command",
            "rm -rf build",
            "1. Yes",
            "2. No (esc)"
        ].join("\n")
        expect(ctx(tail)).toBe("… Bash command\nrm -rf build")
    })
    it("is empty when nothing is above, with no ellipsis", () => {
        expect(ctx("Proceed?\n1. Yes\n2. No")).toBe("")
        expect(promptContext({})).toBe("")
    })
})

describe("main's window cut (contextCut beyond the 2-line slice)", () => {
    it("rows above the window were dropped", () => {
        const text = Array.from({ length: 20 }, (_, i) => "line " + i).join("\n")
        expect(windowCut(text, text.length, 16)).toBe(true)
    })
    it("the char cap split the first line", () => {
        expect(windowCut("tail of a long line\nq?", 5000, 16)).toBe(true)
        expect(windowCut("\nwhole line\nq?", 5000, 16)).toBe(false)
    })
    it("an uncut short tail is whole", () => {
        expect(windowCut("a\nb", 3, 16)).toBe(false)
    })
})
