import { describe, it, expect } from "vitest"
import { boardCostTotal, cardCostText, cardCostTip } from "../src/renderer/src/cardCostView"
import type { BoardTask } from "../src/renderer/src/board"
import { emptyActivity } from "../src/shared/boardActivity"

const usage = { input: 1200, output: 34_000, cacheRead: 2_000_000, cacheCreate: 50_000, cost: 1.234 }

function card(id: string, extra: Partial<BoardTask> = {}): BoardTask {
    return { id, projectId: "p1", title: id, column: "doing", createdAt: 1, ...extra }
}

describe("card cost copy", () => {
    it("labels the dollar figure as an estimate on its face", () => {
        expect(cardCostText(usage)).toBe("2.1M tok · est. $1.23")
        expect(cardCostText({ ...usage, cost: 0.001 })).toContain("est. <$0.01")
    })
    it("explains source, breakdown and that it is not a bill", () => {
        const tip = cardCostTip(usage, false, true)
        expect(tip).toContain("own agent session so far")
        expect(tip).toContain("2,085,200 tokens: 1,200 input · 34,000 output · 2,000,000 cache read · 50,000 cache write")
        expect(tip).toContain("Not a bill")
        expect(tip).not.toContain("too long")
        // What the figure leaves out is said, not implied away.
        expect(tip).toContain("before a /clear or resume")
        expect(tip).toContain("subagents that write their own transcript")
    })
    it("names the 1-hour cache share of the writes when there is one", () => {
        expect(cardCostTip({ ...usage, cacheCreate1h: 40_000 }, false, false)).toContain("50,000 cache write (40,000 to the 1-hour cache)")
    })
    it("shows tokens without a dollar figure when part of the session has no price", () => {
        const u = { ...usage, unpriced: 3_000 }
        expect(cardCostText(u)).toBe("2.1M tok")
        const tip = cardCostTip(u, false, false)
        expect(tip).toContain("3,000 tokens are from a model DevDeck has no price for")
        expect(tip).not.toContain("$")
    })
    it("says a partial read undercounts", () => {
        expect(cardCostTip(usage, true, false)).toContain("real figure is higher")
    })
})

describe("board total", () => {
    const withUsage = (id: string, partial = false): BoardTask =>
        card(id, { dispatchedAt: 5, activity: { ...emptyActivity().summary, partial, usage } })

    it("is null when no card has a matched session", () => {
        expect(boardCostTotal([card("a", { dispatchedAt: 5 }), card("b")], "p1")).toBeNull()
    })
    it("sums matched cards of this project only and counts the unmatched", () => {
        const t = boardCostTotal(
            [withUsage("a"), withUsage("b"), card("c", { dispatchedAt: 5 }), { ...withUsage("x"), projectId: "p2" }],
            "p1"
        )!
        expect(t.text).toBe("4.2M tok · est. $2.47 on 2 cards")
        expect(t.tip).toContain("1 dispatched card has no counted session yet and is not included")
        expect(t.tip).not.toContain("higher")
    })
    it("drops the dollar figure from the total when any card has unpriced tokens", () => {
        const odd = card("u", { dispatchedAt: 5, activity: { ...emptyActivity().summary, usage: { ...usage, unpriced: 10 } } })
        const t = boardCostTotal([withUsage("a"), odd], "p1")!
        expect(t.text).toBe("4.2M tok on 2 cards")
        expect(t.tip).toContain("no price for")
    })
    it("flags a partial transcript in the total", () => {
        expect(boardCostTotal([withUsage("a", true)], "p1")!.tip).toContain("real figure is higher")
    })
})
