import { describe, it, expect } from "vitest"
import { jumpTarget } from "../src/renderer/src/jumpTarget"
import { promptContext } from "../src/renderer/src/missionTail"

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
    const tail = [
        "Reading src/a.ts ...",
        "Edit file src/a.ts",
        "Do you want to make this edit?",
        "1. Yes",
        "2. No, and tell Claude what to do differently (esc)"
    ].join("\n")
    it("is the lines above the question, not the Deny option", () => {
        expect(promptContext(tail, "Do you want to make this edit?")).toBe("Reading src/a.ts ...\nEdit file src/a.ts")
    })
    it("uses the lines above the first option when there is no question", () => {
        const t = ["Bash command", "rm -rf build", "1. Yes", "2. No (esc)"].join("\n")
        expect(promptContext(t, "Permission requested")).toBe("Bash command\nrm -rf build")
    })
    it("is empty when nothing is above", () => {
        expect(promptContext("Proceed?\n1. Yes\n2. No", "Proceed?")).toBe("")
    })
})
