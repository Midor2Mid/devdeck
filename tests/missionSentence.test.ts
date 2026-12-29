import { describe, it, expect } from "vitest"
import { countWord, missionSentence, missionSentenceTip, projectList } from "../src/renderer/src/missionSentence"
import { summarizeSessions, type SummaryItem } from "../src/renderer/src/sessionSummary"
import type { Verdict, WantKind } from "../src/renderer/src/tileState"

/** One session as Mission would tally it. `seen` only matters for the two hand-over states. */
function a(verdict: Verdict, project = "api-server", opts: { declared?: boolean; seen?: boolean } = {}): SummaryItem {
    const nag: Record<Verdict, WantKind | null> = {
        "needs-you": "attention",
        stalled: "stalled",
        waiting: "waiting",
        working: null,
        idle: null,
        "not-running": null
    }
    return { tally: { verdict, want: opts.seen ? null : nag[verdict] }, project, declared: !!opts.declared }
}
const say = (...items: SummaryItem[]): string => missionSentence(summarizeSessions(items))

describe("missionSentence", () => {
    it("says when nothing runs", () => {
        expect(say()).toBe("No agents running")
        expect(say(a("not-running"))).toBe("No agents running")
    })
    it("leads with who needs you, in the tile's words and order", () => {
        expect(say(a("working"), a("waiting", "web", { declared: true }), a("needs-you"), a("stalled", "web"))).toBe(
            "One agent needs you in api-server, one stalled in web, one waiting for you in web, one working"
        )
    })
    it("states a question as a fact - a bell or a parsed prompt is never 'possibly'", () => {
        expect(say(a("needs-you"), a("needs-you", "web"))).toBe("Two agents need you in api-server and web")
    })
    it("keeps 'possibly' for a hand-back DevDeck inferred from silence", () => {
        expect(say(a("waiting"))).toBe("One agent possibly waiting for you in api-server")
        expect(say(a("waiting", "api", { declared: true }), a("waiting", "web"), a("idle"))).toBe(
            "One agent waiting for you in api, one possibly waiting for you in web, one idle"
        )
    })
    it("never calls a want you have seen idle", () => {
        expect(say(a("waiting", "x", { seen: true }), a("idle"))).toBe("One agent waiting (seen), one idle")
        expect(say(a("needs-you", "x", { seen: true }))).toBe("One agent needs you (seen)")
    })
    it("lists many projects compactly", () => {
        expect(projectList(["a", "b", "a"])).toBe("a and b")
        expect(projectList(["a", "b", "c"])).toBe("a, b and c")
        expect(projectList(["a", "b", "c", "d"])).toBe("a, b and 2 other projects")
        expect(say(a("needs-you", "a"), a("needs-you", "b"), a("needs-you", "c"))).toBe(
            "Three agents need you in a, b and c"
        )
    })
    it("uses digits past ten", () => {
        expect(countWord(11)).toBe("11")
        expect(say(...Array.from({ length: 12 }, () => a("idle")))).toBe("12 agents idle")
    })
})

describe("missionSentenceTip", () => {
    it("explains only the provenance the sentence uses, each line a full sentence", () => {
        const tip = (...items: SummaryItem[]): string | undefined => missionSentenceTip(summarizeSessions(items))
        expect(tip(a("working"))).toBeUndefined()
        expect(tip(a("needs-you"))).toBeUndefined()
        expect(tip(a("waiting"))).toMatch(/DevDeck's reading/)
        const both = tip(a("waiting", "x", { declared: true }), a("waiting"))!
        for (const line of both.split("\n")) expect(line).toMatch(/\.$/)
    })
})
