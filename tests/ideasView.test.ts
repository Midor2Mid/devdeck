import { describe, it, expect } from "vitest"
import {
    acceptToCard,
    laterItems,
    statusLine,
    ideasViewState,
    attemptSentence,
    pickerLabel,
    leakCopy,
    evidenceView,
    stageRows,
    runDetailRows,
    rankShown,
    rulingShown,
    decisionLine,
    findDevdeckProject,
    acceptPlan,
    fmtDur,
    fmtTok,
    fmtWhen
} from "../src/renderer/src/ideas"
import { MAX_NOTES_LENGTH } from "../src/renderer/src/board"
import type { DecisionRec, Finalist, IdeasReport, IdeasStatus, StageResult } from "../src/shared/ideas"

const T0 = new Date(2026, 11, 16, 9, 10, 0).getTime()

function finalist(over: Partial<Finalist> = {}): Finalist {
    return {
        id: "abc123",
        lens: "friction",
        title: "Restart the dev server after .env edits",
        problem: "You restart dev servers by hand.",
        evidence: ["U3", "U7", "C2"],
        proposal: "Watch .env and offer a restart.",
        size: "M",
        risk: "Noisy for big repos.",
        rank: 1,
        why: "Seen across three projects.",
        ruling: "fits",
        rulingNote: "Belongs in the loop.",
        ...over
    }
}

const ok = (stage: StageResult["stage"], tokens?: number, ms = 1000): StageResult => ({ stage, status: "ok", ms, tokens })

function report(over: Partial<IdeasReport> = {}): IdeasReport {
    return {
        id: "2026-12-16",
        startedAt: T0,
        finishedAt: T0 + 4 * 60_000,
        model: "sonnet",
        finalists: [finalist()],
        dropped: [],
        stages: [
            ok("gather"),
            ok("brief-usage", 20_000),
            ok("brief-conversations", 30_000),
            ok("leak"),
            ok("propose-friction", 40_000),
            ok("propose-manual", 40_000),
            ok("propose-market", 30_000),
            ok("propose-subtraction", 10_000),
            ok("review", 8_000),
            ok("direct", 4_000)
        ],
        incomplete: [],
        tokens: 182_000,
        ...over
    }
}

const status = (over: Partial<IdeasStatus> = {}): IdeasStatus => ({ running: false, claude: "found", ...over })

const rec = (over: Partial<DecisionRec>): DecisionRec => ({
    ideaId: "i1",
    reportId: "2026-12-12",
    title: "An idea",
    decision: "later",
    at: T0,
    ...over
})

describe("acceptToCard", () => {
    it("puts problem, proposal, evidence and the report date in the notes, in that order", () => {
        const c = acceptToCard(finalist(), report())
        expect(c.title).toBe("Restart the dev server after .env edits")
        expect(c.notes).toBe(
            "Problem: You restart dev servers by hand.\n\n" +
                "Proposal: Watch .env and offer a restart.\n\n" +
                "Evidence: U3, U7, C2\n\n" +
                `From the Ideas report of ${fmtWhen(T0 + 4 * 60_000, Number.MAX_SAFE_INTEGER)}.`
        )
        const n = c.notes
        expect(n.indexOf("Problem:")).toBeLessThan(n.indexOf("Proposal:"))
        expect(n.indexOf("Proposal:")).toBeLessThan(n.indexOf("Evidence:"))
        expect(n.indexOf("Evidence:")).toBeLessThan(n.indexOf("From the Ideas report"))
    })

    it("writes each cited observation's text into the notes when the report kept the brief", () => {
        const brief = { usage: [{ id: "U3", text: "Restarts a dev server by hand most days." }], conversations: [{ id: "C2", text: "Asks the agent to restart [name]." }] }
        const c = acceptToCard(finalist({ evidence: ["U3", "U7", "C2", "https://example.com/a"] }), report({ brief }))
        expect(c.notes).toContain(
            "Evidence:\n" +
                "- Usage signal U3: Restarts a dev server by hand most days.\n" +
                "- Usage signal U7\n" +
                "- From your conversations C2: Asks the agent to restart [name].\n" +
                "- https://example.com/a\n\n"
        )
    })

    it("clips the notes to the board's cap", () => {
        const c = acceptToCard(finalist({ problem: "x".repeat(MAX_NOTES_LENGTH * 2) }), report())
        expect(c.notes.length).toBe(MAX_NOTES_LENGTH)
    })
})

describe("laterItems", () => {
    it("lists later decisions from other reports", () => {
        const out = laterItems([rec({ ideaId: "a" }), rec({ ideaId: "b", reportId: "2026-12-16" })], "2026-12-16")
        expect(out.map((d) => d.ideaId)).toEqual(["a"])
    })

    it("excludes an item that was later accepted or dismissed", () => {
        const out = laterItems(
            [
                rec({ ideaId: "a", at: 1 }),
                rec({ ideaId: "a", decision: "accepted", at: 2 }),
                rec({ ideaId: "b", decision: "dismissed" })
            ],
            "2026-12-16"
        )
        expect(out).toEqual([])
    })
})

describe("statusLine", () => {
    it("is empty when there has never been a run and claude is known", () => {
        expect(statusLine(status(), undefined, { isLatest: true, cancelling: false, now: T0 })).toBe("")
    })

    it("says it is checking when claude is still being looked up and there are no reports", () => {
        expect(statusLine(status({ claude: "unknown" }), undefined, { isLatest: true, cancelling: false, now: T0 })).toBe(
            "Checking for Claude Code…"
        )
    })

    it("reports running, and cancelling", () => {
        const s = status({ running: true, stage: "review" })
        expect(statusLine(s, report(), { isLatest: true, cancelling: false, now: T0 })).toBe("Generating ideas…")
        expect(statusLine(s, report(), { isLatest: true, cancelling: true, now: T0 })).toBe("Cancelling…")
    })

    it("summarises the latest report as a receipt", () => {
        expect(statusLine(status(), report(), { isLatest: true, cancelling: false, now: Number.MAX_SAFE_INTEGER })).toBe(
            `Last run ${fmtWhen(T0 + 4 * 60_000, Number.MAX_SAFE_INTEGER)} · 8 agents · 4m · 182k tokens · Sonnet`
        )
    })

    it("names an older report and says 'at least' when a partial run's stage has no token count", () => {
        const r = report({
            stages: [ok("gather"), ok("brief-usage", 20_000), { stage: "review", status: "timeout", ms: 5000 }, { stage: "brief-conversations", status: "skipped", ms: 0 }],
            incomplete: ["The review timed out, so these ideas are unranked and were not reviewed."],
            tokens: 20_000
        })
        const line = statusLine(status(), r, { isLatest: false, cancelling: false, now: Number.MAX_SAFE_INTEGER })
        expect(line).toBe(`Report from ${fmtWhen(r.finishedAt, Number.MAX_SAFE_INTEGER)} · 2 agents · 4m · at least 20k tokens · Sonnet`)
    })

    it("does not claim 'at least 0 tokens' when no stage reported a count", () => {
        const r = report({ finalists: [], stages: [ok("gather"), { stage: "brief-usage", status: "failed", ms: 1 }], tokens: 0 })
        const line = statusLine(status(), r, { isLatest: true, cancelling: false, now: Number.MAX_SAFE_INTEGER })
        expect(line).toContain("· token count unavailable ·")
        expect(line).not.toContain("at least")
    })
})

describe("formats", () => {
    it("duration", () => {
        expect(fmtDur(45_000)).toBe("45s")
        expect(fmtDur(4 * 60_000 + 10_000)).toBe("4m")
        expect(fmtDur(65 * 60_000)).toBe("1h 5m")
    })
    it("tokens", () => {
        expect(fmtTok(940)).toBe("940")
        expect(fmtTok(1234)).toBe("1.2k")
        expect(fmtTok(182_000)).toBe("182k")
    })
    it("when: Today for today", () => {
        expect(fmtWhen(T0, T0 + 60_000)).toMatch(/^Today, /)
        expect(fmtWhen(T0, T0 + 3 * 86_400_000)).not.toMatch(/^Today/)
    })
})

describe("ideasViewState", () => {
    it("A: never run", () => {
        expect(ideasViewState(status(), undefined, null)).toBe("A")
        expect(ideasViewState(status({ claude: "unknown" }), undefined, null)).toBe("A")
    })
    it("B: no claude with no reports, or after a click that found none", () => {
        expect(ideasViewState(status({ claude: "missing" }), undefined, null)).toBe("B")
        expect(ideasViewState(status({ claude: "missing" }), report(), { kind: "refused", reason: "claude-missing" })).toBe("B")
        expect(ideasViewState(status({ claude: "missing" }), report(), null)).toBe("H")
    })
    it("B also covers an npm claude that could not be started, before and after a click", () => {
        expect(ideasViewState(status({ claude: "unsupported" }), undefined, null)).toBe("B")
        expect(ideasViewState(status({ claude: "unsupported" }), report(), { kind: "refused", reason: "claude-unsupported" })).toBe("B")
        expect(ideasViewState(status({ claude: "unsupported" }), report(), { kind: "no-report" })).toBe("B")
        expect(attemptSentence({ kind: "refused", reason: "claude-unsupported" })).toBeNull()
    })
    it("C: the leak check stopped the run", () => {
        const r = report({ finalists: [], stages: [ok("gather"), { stage: "leak", status: "failed", ms: 1, note: "2 private name(s) in the usage section" }] })
        expect(ideasViewState(status(), r, null)).toBe("C")
    })
    it("D: signed out, E: failed, F: empty", () => {
        const signedOut = report({ finalists: [], stages: [{ stage: "brief-usage", status: "failed", ms: 1, note: "claude is not signed in" }] })
        expect(ideasViewState(status(), signedOut, null)).toBe("D")
        const failed = report({ finalists: [], stages: [{ stage: "brief-usage", status: "timeout", ms: 1 }] })
        expect(ideasViewState(status(), failed, null)).toBe("E")
        expect(ideasViewState(status(), report({ finalists: [] }), null)).toBe("F")
    })
    it("G: partial, H: complete", () => {
        expect(ideasViewState(status(), report({ incomplete: ["x"] }), null)).toBe("G")
        expect(ideasViewState(status(), report(), null)).toBe("H")
    })
})

describe("attemptSentence", () => {
    it("answers each refusal and end of run", () => {
        expect(attemptSentence({ kind: "refused", reason: "running" })).toBe("A run is already going.")
        expect(attemptSentence({ kind: "refused", reason: "locked" })).toBe(
            "Couldn't start: another DevDeck window is already generating ideas."
        )
        expect(attemptSentence({ kind: "refused", reason: "other" })).toBe("Couldn't start a run.")
        expect(attemptSentence({ kind: "cancelled" })).toBe("Cancelled. No report was made.")
        expect(attemptSentence({ kind: "no-report" })).toMatch(/^The run stopped without writing a report\./)
        // Carried by state B, not the status line.
        expect(attemptSentence({ kind: "refused", reason: "claude-missing" })).toBeNull()
        expect(attemptSentence({ kind: "started" })).toBeNull()
    })
})

describe("pickerLabel", () => {
    const e = (outcome: "complete" | "partial" | "stopped" | "failed" | "empty", finalists = 3) => ({ id: "x", finishedAt: T0, finalists, outcome })
    it("uses the shared outcome, so a stopped run never reads as empty", () => {
        const w = fmtWhen(T0, 0)
        expect(pickerLabel(e("complete"), true, 0)).toBe(`Latest · ${w} · 3 ideas`)
        expect(pickerLabel(e("complete", 1), false, 0)).toBe(`${w} · 1 idea`)
        expect(pickerLabel(e("partial", 2), false, 0)).toBe(`${w} · 2 ideas, incomplete`)
        expect(pickerLabel(e("stopped", 0), false, 0)).toBe(`${w} · stopped for privacy`)
        expect(pickerLabel(e("failed", 0), false, 0)).toBe(`${w} · failed`)
        expect(pickerLabel(e("empty", 0), false, 0)).toBe(`${w} · no ideas`)
    })
})

describe("leakCopy", () => {
    it("parses section and count from the leak note", () => {
        expect(leakCopy("1 private name(s) in the usage section")).toEqual({ section: "usage", names: "a name" })
        expect(leakCopy("3 private name(s) in the usage and conversations section")).toEqual({
            section: "usage and conversations",
            names: "3 names"
        })
    })
    it("degrades honestly when the note can't be read", () => {
        expect(leakCopy(undefined)).toEqual({ section: null, names: "names" })
        expect(leakCopy("private name(s) in the conversations section")).toEqual({ section: "conversations", names: "names" })
    })
})

describe("evidenceView", () => {
    it("groups U and C ids, splits out URLs, and keeps the rest as text", () => {
        const v = evidenceView(["U3", "C2", "U7", "https://example.com/a/b?c=1", "javascript:alert(1)", "a note"])
        expect(v.usage).toEqual(["U3", "U7"])
        expect(v.conversations).toEqual(["C2"])
        expect(v.urls).toEqual([{ url: "https://example.com/a/b?c=1", host: "example.com", path: "/a/b?c=1" }])
        expect(v.other).toEqual(["javascript:alert(1)", "a note"])
    })
    it("attaches the observation text when the report kept the brief; an unknown id stays an id", () => {
        const brief = { usage: [{ id: "U3", text: "uses the terminal heavily" }], conversations: [{ id: "C2", text: "asks for restarts" }] }
        const v = evidenceView(["U3", "C2", "U7"], brief)
        expect(v.observed).toEqual([
            { id: "U3", kind: "usage", text: "uses the terminal heavily" },
            { id: "C2", kind: "conversations", text: "asks for restarts" }
        ])
        expect(v.usage).toEqual(["U7"])
        expect(v.conversations).toEqual([])
    })
    it("reads a hand-edited brief defensively", () => {
        const v = evidenceView(["U1"], { usage: [null, { id: "U1", text: 5 }], conversations: "x" } as never)
        expect(v.observed).toEqual([])
        expect(v.usage).toEqual(["U1"])
    })
    it("does not treat an unparsable http string as a link", () => {
        expect(evidenceView(["http://"]).urls).toEqual([])
    })
    it("opens the parsed URL whose host is shown, not the agent's raw string (security review)", () => {
        // WHATWG reads "\\" as "/", so the shown host is good.example; Open must
        // send exactly that URL rather than the raw text to ShellExecute.
        const [u] = evidenceView(["https://good.example\\@evil.example/x"]).urls
        expect(u.host).toBe("good.example")
        expect(new URL(u.url).host).toBe(u.host)
        expect(u.url).toBe("https://good.example/@evil.example/x")
    })
})

describe("stageRows", () => {
    it("marks before / current / after and collapses the proposers", () => {
        const rows = stageRows("propose-market")
        expect(rows.map((r) => r.state)).toEqual(["before", "before", "before", "before", "current", "after", "after"])
        expect(rows[4].label).toBe("Proposing ideas (4 lenses, 2 at a time)")
    })
    it("with no stage known, nothing is current", () => {
        expect(stageRows(undefined).every((r) => r.state === "after")).toBe(true)
    })
})

describe("runDetailRows", () => {
    it("labels stages, splits proposers per lens and words statuses", () => {
        const rows = runDetailRows(
            report({
                stages: [ok("gather"), { stage: "propose-manual", status: "timeout", ms: 65_000, note: "timed out" }, { stage: "propose-market", status: "skipped", ms: 0, note: "web research is turned off in Settings" }]
            })
        )
        expect(rows[0]).toMatchObject({ label: "Reading local usage and crash data", status: "done", loud: false, tokens: "—" })
        expect(rows[1]).toMatchObject({ label: "Proposing: repeated work", status: "timed out", loud: true, dur: "1m" })
        expect(rows[2]).toMatchObject({ label: "Proposing: market", status: "skipped", note: "web research is turned off in Settings" })
    })

    it("shows the leak stage as name removal, with the redaction counts as its note (Task 11c)", () => {
        const rows = runDetailRows(report({ stages: [{ stage: "leak", status: "ok", ms: 3, note: "redacted 2 name(s), dropped 1 observation(s)" }] }))
        expect(rows[0]).toMatchObject({
            label: "Removing private names from the briefs",
            status: "done",
            loud: false,
            note: "redacted 2 name(s), dropped 1 observation(s)"
        })
        expect(stageRows("leak").find((r) => r.state === "current")?.label).toBe("Removing private names from the briefs")
    })
})

describe("rank and ruling read stage status, not placeholders", () => {
    it("UNRANKED when review is not ok", () => {
        expect(rankShown(report())).toBe(true)
        expect(rankShown(report({ stages: [{ stage: "review", status: "failed", ms: 1 }] }))).toBe(false)
        expect(rankShown(report({ stages: [] }))).toBe(false)
    })
    it("NO RULING when direct is not ok, whatever the placeholder says", () => {
        const r = report({ stages: [ok("review"), { stage: "direct", status: "timeout", ms: 1 }] })
        expect(rulingShown(r, finalist({ ruling: "stretches", rulingNote: "no ruling" }))).toBe("none")
        expect(rulingShown(report(), finalist({ ruling: "stretches" }))).toBe("stretches")
        expect(rulingShown(report(), finalist())).toBe("fits")
    })
})

describe("decisionLine", () => {
    it("says when a decision came from another report", () => {
        const d = rec({ decision: "dismissed", reportId: "2026-12-12", at: T0 })
        expect(decisionLine(d, "2026-12-16", undefined).text).toMatch(/^You dismissed this on /)
        expect(decisionLine(rec({ reportId: "2026-12-12" }), "2026-12-16", undefined).text).toMatch(/^You saved this for later on /)
    })
    it("collapses to the plain line for this report", () => {
        expect(decisionLine(rec({ reportId: "r", decision: "later" }), "r", undefined)).toEqual({ text: "Saved for later", change: true })
        expect(decisionLine(rec({ reportId: "r", decision: "dismissed", reason: "too big" }), "r", undefined)).toEqual({
            text: "Dismissed",
            reason: "too big",
            change: true
        })
        expect(decisionLine(rec({ reportId: "r", decision: "accepted" }), "r", undefined).text).toMatch(/^Accepted /)
        expect(decisionLine(rec({ reportId: "r", decision: "accepted" }), "r", "devdeck")).toEqual({
            text: "Added to Tasks in devdeck. Dispatching it sends only the title; the notes stay on the card.",
            change: false,
            openTasks: true
        })
    })
})

describe("findDevdeckProject", () => {
    it("matches the name case-insensitively and takes the first", () => {
        const ps = [
            { id: "1", name: "site" },
            { id: "2", name: "DevDeck" },
            { id: "3", name: "devdeck" }
        ]
        expect(findDevdeckProject(ps)?.id).toBe("2")
        expect(findDevdeckProject([{ id: "1", name: "devdeck-old" }])).toBeUndefined()
    })
})

describe("acceptPlan", () => {
    const devdeck = { id: "2", name: "devdeck" }
    const site = { id: "1", name: "site" }
    it("adds the card on the first press", () => {
        expect(acceptPlan(undefined, devdeck)).toEqual({ addCard: true, project: devdeck })
    })
    it("a retry after a failed decide records the decision only, on the board it already went to", () => {
        expect(acceptPlan(site, devdeck)).toEqual({ addCard: false, project: site })
    })
    it("with no target and nothing added, there is no plan", () => {
        expect(acceptPlan(undefined, undefined)).toBeNull()
    })
})
