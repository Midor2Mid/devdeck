import { describe, it, expect } from "vitest"
import {
    runTotals,
    filterRuns,
    formatCostExact,
    formatDuration,
    runsSentence,
    pricedReason,
    readRun,
    runCostText,
    type RunTotals
} from "../src/renderer/src/ledgerView"
// The board's compact rendering of the same money, asserted alongside the
// ledger's so the one thing they must share (the floor) and the one thing they
// must not (precision above it) are both pinned in the same place.
import { formatCost as boardFormatCost } from "../src/renderer/src/board"
import type { RunRecord } from "../src/main/ledger"

function rec(over: Partial<RunRecord> = {}): RunRecord {
    return {
        id: "r1", kind: "card", projectId: "p1", projectName: "Proj",
        label: "Fix the login redirect", startedAt: 1000, endedAt: 2000,
        agentIds: ["claude"], cost: 0.42, tokens: 1234, exclusive: true, ...over
    }
}

describe("pricedReason", () => {
    it("is unpriced with no bucket, or a bucket of zero tokens", () => {
        expect(pricedReason(null, undefined)).toBe("unpriced")
        expect(pricedReason(undefined, "shared")).toBe("unpriced")
        expect(pricedReason({ tokens: 0 }, undefined)).toBe("unpriced")
        // Unpriced outranks shared: there is no figure to attribute.
        expect(pricedReason({ tokens: 0 }, "shared")).toBe("unpriced")
    })

    it("is unpriced when every token is from a model with no price", () => {
        expect(pricedReason({ tokens: 50, unpriced: 50 }, undefined)).toBe("unpriced")
    })

    it("passes the attribution reason through for a real price", () => {
        expect(pricedReason({ tokens: 50 }, undefined)).toBeUndefined()
        expect(pricedReason({ tokens: 50, unpriced: 10 }, "shared")).toBe("shared")
    })
})

describe("readRun", () => {
    it("re-reads an old exclusive zero-token $0 as unpriced", () => {
        const r = readRun(rec({ cost: 0, tokens: 0, exclusive: true }))
        expect(r).toMatchObject({ exclusive: false, reason: "unpriced" })
    })

    it("leaves a priced record untouched (same object)", () => {
        const priced = rec()
        expect(readRun(priced)).toBe(priced)
        const shared = rec({ cost: 0, tokens: 0, exclusive: false, reason: "shared" })
        expect(readRun(shared)).toBe(shared)
    })

    it("keeps an old $0 out of the total", () => {
        const t = runTotals([rec(), rec({ id: "r2", cost: 0, tokens: 0 })].map(readRun))
        expect(t).toMatchObject({ counted: 1, excluded: 1, excludedUnpriced: 1 })
    })
})

describe("runCostText", () => {
    it("says 'not priced' for an unpriced run, never $0", () => {
        const r = runCostText(rec({ cost: 0, tokens: 0, exclusive: false, reason: "unpriced" }))
        expect(r.text).toBe("not priced")
        expect(r.text).not.toMatch(/\$/)
    })

    it("keeps the ~ attribution for a shared run and nothing for a receipt", () => {
        expect(runCostText(rec({ exclusive: false, reason: "shared" })).text).toBe("~$0.42")
        expect(runCostText(rec()).text).toBe("$0.42")
    })
})

describe("runTotals", () => {
    it("sums only exclusive runs and reports the exclusions", () => {
        const t = runTotals([
            rec({ cost: 1, tokens: 10, exclusive: true }),
            rec({ cost: 2, tokens: 20, exclusive: true }),
            rec({ cost: 99, tokens: 990, exclusive: false, reason: "shared" })
        ])
        expect(t).toEqual({
            cost: 3, counted: 2, excluded: 1, excludedShared: 1, excludedUnpriced: 0
        })
    })

    it("reports zero with the exclusion count when nothing is eligible", () => {
        // Not an empty string, not a dash: the honest answer is $0 plus the
        // reason the rows on screen did not contribute to it.
        expect(runTotals([rec({ cost: 5, exclusive: false, reason: "shared" })])).toEqual({
            cost: 0, counted: 0, excluded: 1, excludedShared: 1, excludedUnpriced: 0
        })
    })

    it("counts the two exclusion reasons apart", () => {
        const t = runTotals([
            rec({ exclusive: false, reason: "shared" }),
            rec({ exclusive: false, reason: "unpriced" }),
            rec({ exclusive: false, reason: "unpriced" })
        ])
        expect(t).toMatchObject({ excluded: 3, excludedShared: 1, excludedUnpriced: 2 })
    })

    // Written before runs carried a reason. It is excluded, and that is all it
    // says - inventing one for it is the fabrication the field exists to stop.
    it("counts a reasonless exclusion without guessing at a reason", () => {
        const t = runTotals([rec({ exclusive: false })])
        expect(t).toMatchObject({ excluded: 1, excludedShared: 0, excludedUnpriced: 0 })
    })

    // "unknown" says the same thing a reasonless record says - DevDeck cannot
    // vouch for this figure - so it lands in the same remainder rather than
    // getting a clause that would imply more than is known.
    it("counts an explicit unknown alongside the reasonless ones", () => {
        const t = runTotals([rec({ exclusive: false, reason: "unknown" })])
        expect(t).toMatchObject({ excluded: 1, excludedShared: 0, excludedUnpriced: 0 })
    })

    it("is zero for no runs at all", () => {
        expect(runTotals([])).toEqual({
            cost: 0, counted: 0, excluded: 0, excludedShared: 0, excludedUnpriced: 0
        })
    })
})

describe("filterRuns", () => {
    it("filters by kind and by project independently and together", () => {
        const runs = [
            rec({ id: "a", kind: "card", projectId: "p1" }),
            rec({ id: "b", kind: "pipeline", projectId: "p1" }),
            rec({ id: "c", kind: "card", projectId: "p2" })
        ]
        expect(filterRuns(runs, "card").map((r) => r.id)).toEqual(["a", "c"])
        expect(filterRuns(runs, undefined, "p1").map((r) => r.id)).toEqual(["a", "b"])
        expect(filterRuns(runs, "card", "p1").map((r) => r.id)).toEqual(["a"])
        expect(filterRuns(runs).map((r) => r.id)).toEqual(["a", "b", "c"])
    })
})

describe("formatCostExact", () => {
    it("writes zero as $0, never blank and never a dash", () => {
        expect(formatCostExact(0)).toBe("$0")
        expect(formatCostExact(4.184)).toBe("$4.18")
    })

    // The ledger used to carry its own sub-cent rule, which rendered real work
    // as "$0.00" - free, which it was not - in the one panel that exists to be
    // honest about money. The floor is now board.costFloor, shared with the
    // figure the board prints for the same money.
    it("shares the sub-cent floor with the board, so real work never reads as free", () => {
        expect(formatCostExact(0.004)).toBe("<$0.01")
        expect(boardFormatCost(0.004)).toBe("<$0.01")
    })

    // The floor is shared; the precision above it is not, and deliberately so.
    // A cost pill in a dense board row wants a magnitude at a glance, but the
    // Runs total is the headline figure of a ledger whose whole claim on the
    // user's trust is that it is precise about money - and it sits directly
    // above per-row costs it has to agree with. Rounding 50c away there is the
    // feature undercutting itself.
    it("keeps exact cents above $10, where the board's compact rule rounds", () => {
        expect(formatCostExact(12.5)).toBe("$12.50")
        expect(formatCostExact(1234.567)).toBe("$1234.57")
        expect(boardFormatCost(12.5)).toBe("$13")
    })
})

describe("runsSentence", () => {
    const totals = (over: Partial<RunTotals> = {}): RunTotals => ({
        cost: 0, counted: 0, excluded: 0, excludedShared: 0, excludedUnpriced: 0, ...over
    })

    it("counts the rows on screen, not the rows that paid into the total", () => {
        // 15 rows, 3 of them attributions: the money is the exclusive 12's, but
        // "N runs" describes what the user is looking at. Stating 12 above 15
        // rendered rows would be false about the screen.
        const s = runsSentence(
            totals({ cost: 4.18, counted: 12, excluded: 3, excludedShared: 3 }),
            15,
            "some"
        )
        expect(s.count).toBe(15)
        expect(s.unit).toBe("runs")
        expect(s.cost).toBe("$4.18")
        expect(s.why).toBe("3 excluded from the total (shared a project with another session)")
    })

    it("says 'not priced', not $0, when no row on screen had a price", () => {
        const s = runsSentence(totals({ excluded: 1, excludedUnpriced: 1 }), 1, "some")
        expect(s.cost).toBe("not priced")
        expect(s.why).toBe("1 excluded from the total (had no cost to vouch for)")
    })

    it("says $0 and why when every row on screen is an attribution", () => {
        const s = runsSentence(totals({ excluded: 3, excludedShared: 3 }), 3, "some")
        expect(s.count).toBe(3)
        expect(s.cost).toBe("$0")
        expect(s.why).toBe("3 excluded from the total (shared a project with another session)")
    })

    // The two reasons are different facts about the user's money, so a mix says
    // both - and each gets its own count, because one number can no longer
    // stand for the whole clause.
    it("names each exclusion reason when the excluded rows differ", () => {
        const s = runsSentence(
            totals({ excluded: 4, excludedShared: 1, excludedUnpriced: 3 }),
            4,
            "some"
        )
        expect(s.why).toBe(
            "4 excluded from the total (1 shared a project with another session, " +
                "3 had no cost to vouch for)"
        )
    })

    it("says only that a reasonless exclusion cannot be vouched for", () => {
        expect(runsSentence(totals({ excluded: 2 }), 2, "some").why).toBe(
            "2 excluded from the total (could not be vouched for)"
        )
    })

    it("stays grammatical in the singular when all three reasons are present", () => {
        const s = runsSentence(
            totals({ excluded: 3, excludedShared: 1, excludedUnpriced: 1 }),
            4,
            "some"
        )
        expect(s.why).toBe(
            "3 excluded from the total (1 shared a project with another session, " +
                "1 had no cost to vouch for, 1 could not be vouched for)"
        )
    })

    it("uses the whole-clause phrasing when one reason covers every exclusion", () => {
        expect(runsSentence(totals({ excluded: 2, excludedUnpriced: 2 }), 2, "some").why).toBe(
            "2 excluded from the total (had no cost to vouch for)"
        )
    })

    it("distinguishes an empty ledger from a filter that matched nothing", () => {
        expect(runsSentence(totals(), 0, "none").why).toBe("nothing recorded yet")
        expect(runsSentence(totals(), 0, "some").why).toBe("no runs match this filter")
    })

    // The sentence is where the headline figure is actually built, so pin it
    // here too: a formatter that keeps cents is no use if the total reaches the
    // screen through something that rounds.
    it("states the headline total in exact cents, however large it gets", () => {
        expect(runsSentence(totals({ cost: 12.5, counted: 3 }), 3, "some").cost).toBe("$12.50")
        expect(runsSentence(totals({ cost: 1234.567, counted: 90 }), 90, "some").cost).toBe(
            "$1234.57"
        )
    })

    it("has no trailing clause when the total covers every row shown", () => {
        const s = runsSentence(totals({ cost: 1.5, counted: 1 }), 1, "some")
        expect(s.unit).toBe("run")
        expect(s.why).toBe("")
    })
})

describe("formatDuration", () => {
    it("reads in the largest sensible unit", () => {
        expect(formatDuration(45_000)).toBe("45s")
        expect(formatDuration(90_000)).toBe("1m 30s")
        expect(formatDuration(3_700_000)).toBe("1h 1m")
    })
    it("never renders a negative or nonsense duration", () => {
        expect(formatDuration(-5)).toBe("0s")
        expect(formatDuration(NaN)).toBe("0s")
    })
})
