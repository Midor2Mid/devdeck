import { describe, it, expect } from "vitest"
import { countWord, missionSentence, missionSentenceTip, projectList, type SentenceAgent } from "../src/renderer/src/missionSentence"

const a = (state: SentenceAgent["state"], project = "api-server", declared = false): SentenceAgent => ({ project, state, declared })

describe("missionSentence", () => {
    it("says when nothing runs", () => {
        expect(missionSentence([])).toBe("No agents running")
    })
    it("matches the roadmap's example for a declared wait", () => {
        expect(missionSentence([a("working"), a("working", "web"), a("waiting", "api-server", true)])).toBe(
            "Two agents working, one waiting on you in api-server"
        )
    })
    it("labels a guessed wait as a guess", () => {
        expect(missionSentence([a("waiting")])).toBe("One agent possibly waiting on you in api-server")
        expect(missionSentence([a("working"), a("waiting"), a("waiting", "web")])).toBe(
            "One agent working, two possibly waiting on you in api-server and web"
        )
    })
    it("keeps stated and guessed waits apart", () => {
        expect(missionSentence([a("waiting", "api", true), a("waiting", "web", false), a("idle")])).toBe(
            "One agent waiting on you in api, one possibly waiting on you in web, one idle"
        )
    })
    it("never calls a wait you have seen idle", () => {
        expect(missionSentence([a("seen"), a("idle")])).toBe("One agent waiting (seen), one idle")
    })
    it("lists many projects compactly", () => {
        expect(projectList(["a", "b", "a"])).toBe("a and b")
        expect(projectList(["a", "b", "c"])).toBe("a, b and c")
        expect(projectList(["a", "b", "c", "d"])).toBe("a, b and 2 other projects")
        expect(missionSentence([a("waiting", "a", true), a("waiting", "b", true), a("waiting", "c", true)])).toBe(
            "Three agents waiting on you in a, b and c"
        )
    })
    it("uses digits past ten", () => {
        expect(countWord(11)).toBe("11")
        expect(missionSentence(Array.from({ length: 12 }, () => a("idle")))).toBe("12 agents idle")
    })
})

describe("missionSentenceTip", () => {
    it("explains only the provenance the sentence uses, each line a full sentence", () => {
        expect(missionSentenceTip([a("working")])).toBeUndefined()
        expect(missionSentenceTip([a("waiting")])).toMatch(/DevDeck's reading/)
        const both = missionSentenceTip([a("waiting", "x", true), a("waiting")])!
        for (const line of both.split("\n")) expect(line).toMatch(/\.$/)
    })
})
