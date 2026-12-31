import { describe, it, expect } from "vitest"
import {
    summarizeSessions,
    summaryLine,
    wantTotal,
    VERDICT_WORD,
    type SummaryItem
} from "../src/renderer/src/sessionSummary"
import { missionSentence } from "../src/renderer/src/missionSentence"
import { sessionVerdict, tallySession, wantsYou, type WantInput } from "../src/renderer/src/tileState"
import { keyStatusFor } from "../src/renderer/src/keyStatus"
import { blockedWord } from "../src/renderer/src/declaredSignal"
import { STALL_MS } from "../src/renderer/src/missionTail"
import type { ApprovalPrompt } from "../src/renderer/src/approval"

/**
 * ONE BLOCKED SESSION, ONE VERDICT (ux 2026-12-30 #1).
 *
 * The deck strip, Mission's sentence and the deck bar read the same frame and
 * used to say "3 waiting for you", "three possibly waiting on you" and "2 want
 * you" for it. They are now three readings of one `summarizeSessions`, and
 * this file holds them to the same numbers for the same sessions.
 */

const NOW = 10_000_000
const prompt: ApprovalPrompt = { kind: "menu", question: "Proceed?", approve: "1", deny: "3" } as ApprovalPrompt

const base: WantInput = {
    status: "idle",
    prompt: null,
    exitCode: undefined,
    lastAt: NOW - 1_000,
    awaited: false,
    alive: true,
    held: undefined
}
const s = (over: Partial<WantInput>): WantInput => ({ ...base, ...over })

/** sw-30's frame plus the cases around it: a parsed prompt on a finished turn, a bell, a stall, seen and dead. */
const frame: { input: WantInput; seen: boolean }[] = [
    { input: s({ status: "waiting", prompt }), seen: false }, // menu parsed: NEEDS YOU
    { input: s({ status: "waiting", prompt }), seen: true }, // the same, looked at
    { input: s({ status: "attention" }), seen: false }, // a bare bell
    { input: s({ status: "waiting", awaited: true, lastAt: NOW - STALL_MS - 1 }), seen: true }, // stalled, seen anyway
    { input: s({ status: "waiting" }), seen: false }, // a hand-back
    { input: s({ status: "waiting" }), seen: true }, // a hand-back looked at
    { input: s({ status: "working" }), seen: false },
    { input: s({ status: "idle" }), seen: false },
    { input: s({ status: "attention", held: "restart" }), seen: false } // a corpse that was asking
]

const items = (list = frame): SummaryItem[] =>
    list.map(({ input, seen }) => ({ tally: tallySession(input, NOW, seen), project: "demo", declared: false }))

describe("sessionVerdict", () => {
    it("calls a parsed prompt on a finished turn a question, as the tile chip does", () => {
        expect(sessionVerdict(s({ status: "waiting", prompt }), NOW)).toBe("needs-you")
    })
    it("calls a silent awaited session stalled, not waiting for you", () => {
        expect(sessionVerdict(s({ status: "waiting", awaited: true, lastAt: NOW - STALL_MS - 1 }), NOW)).toBe("stalled")
    })
    it("lets nothing outrank a missing process", () => {
        expect(sessionVerdict(s({ status: "attention", prompt, exitCode: 1 }), NOW)).toBe("not-running")
    })
    it("does not read seen - what a session IS never depends on whether you looked", () => {
        expect(tallySession(s({ status: "waiting" }), NOW, true).verdict).toBe("waiting")
    })
})

describe("one frame, one set of numbers", () => {
    const summary = summarizeSessions(items())
    const bar = frame.filter(({ input, seen }) => wantsYou(input, NOW, seen)).length

    it("the bar's count is the strip's wants", () => {
        expect(wantTotal(summary)).toBe(bar)
        expect(bar).toBe(4)
    })

    it("the strip says them in the tile's words, needs you → stalled → waiting → working", () => {
        // The seen question still has NEEDS YOU and a live Approve on its tile,
        // so it is counted with the questions and named, not dropped.
        expect(summaryLine(summary)).toBe("3 need you (1 seen) · 1 stalled · 1 waiting for you · 1 working")
    })

    it("counts as many questions as there are NEEDS YOU cards, seen or not", () => {
        // ux 2027-01-06 #7: two NEEDS YOU cards, one looked at, read "1 needs you".
        const two = summarizeSessions(items([frame[0], frame[1]]))
        expect(summaryLine(two)).toBe("2 need you (1 seen)")
        expect(wantTotal(two)).toBe(1)
    })

    it("the sentence carries the same counts", () => {
        expect(missionSentence(summary)).toBe(
            "Two agents need you in demo, one stalled in demo, one possibly waiting for you in demo, " +
                "one needs you (seen), one waiting (seen), one working, one idle"
        )
    })

    it("splitting the frame by project sums back to the bar", () => {
        const all = items()
        const left = summarizeSessions(all.slice(0, 4))
        const right = summarizeSessions(all.slice(4))
        expect(wantTotal(left) + wantTotal(right)).toBe(bar)
    })

    it("is empty when nothing asks for a look", () => {
        expect(summaryLine(summarizeSessions([]))).toBe("")
        expect(summaryLine(summarizeSessions(items([frame[7], frame[8]])))).toBe("")
    })
})

describe("the per-session word", () => {
    it("is the strip's word", () => {
        expect(blockedWord("attention", null)).toBe(VERDICT_WORD["needs-you"])
        expect(blockedWord("waiting", null)).toBe(VERDICT_WORD.waiting)
    })
})

describe("keyStatusFor raises a finished turn holding a decision", () => {
    const noExit = (): undefined => undefined
    it("paints `attention` where the tile says NEEDS YOU", () => {
        expect(keyStatusFor({ termId: "t", status: "waiting" }, {}, noExit, () => true)).toBe("attention")
        expect(keyStatusFor({ termId: "t", status: "waiting" }, {}, noExit, () => false)).toBe("waiting")
    })
    it("raises nothing else - a working agent with a stale decision is still working", () => {
        expect(keyStatusFor({ termId: "t", status: "working" }, {}, noExit, () => true)).toBe("working")
        expect(keyStatusFor({ termId: "t", status: "idle" }, {}, noExit, () => true)).toBe("idle")
    })
    it("never raises a dead session", () => {
        expect(keyStatusFor({ termId: "t", status: "waiting" }, { t: "restart" }, noExit, () => true)).toBe(
            "not-running"
        )
    })
})
