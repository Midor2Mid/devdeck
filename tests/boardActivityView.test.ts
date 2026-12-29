import { describe, it, expect } from "vitest"
import {
    QUIET_MS,
    actionText,
    forwardTip,
    backTip,
    cardFlag,
    jumpLabel,
    formatElapsed,
    noSummaryLine,
    nowLine,
    phaseMark,
    stripTip,
    tallySegments,
    tallyText
} from "../src/renderer/src/boardActivityView"
import type { ActivitySummary } from "../src/shared/boardActivity"
import type { BoardTask } from "../src/renderer/src/board"

const NOW = 10_000_000

function summary(over: Partial<ActivitySummary> = {}): ActivitySummary {
    return {
        phase: "editing",
        lastAction: "Editing store.ts",
        edits: 11,
        commands: 12,
        reads: 30,
        files: 4,
        lastCheck: null,
        partial: false,
        updatedAt: NOW - 3000,
        ...over
    }
}

function card(over: Partial<BoardTask> = {}): BoardTask {
    return { id: "c1", projectId: "p1", title: "Fix it", column: "doing", createdAt: 1, ...over }
}

describe("formatElapsed", () => {
    it("is minute-resolution: <1m, Nm, Nh Nm", () => {
        expect(formatElapsed(0)).toBe("<1m")
        expect(formatElapsed(59_999)).toBe("<1m")
        expect(formatElapsed(60_000)).toBe("1m")
        expect(formatElapsed(14 * 60_000 + 30_000)).toBe("14m")
        expect(formatElapsed(59 * 60_000 + 59_000)).toBe("59m")
        expect(formatElapsed(60 * 60_000)).toBe("1h 0m")
        expect(formatElapsed(80 * 60_000)).toBe("1h 20m")
    })
})

describe("actionText", () => {
    it("shows lastAction as given", () => {
        expect(actionText(summary())).toBe("Editing store.ts")
    })

    it("remaps a leading Running to Checking for the testing phase only", () => {
        expect(actionText(summary({ phase: "testing", lastAction: "Running npm test" }))).toBe("Checking npm test")
        expect(actionText(summary({ phase: "testing", lastAction: "Running tsc" }))).toBe("Checking tsc")
        expect(actionText(summary({ phase: "running", lastAction: "Running git status" }))).toBe("Running git status")
    })

    it("falls back to the phase verb when lastAction is empty", () => {
        expect(actionText(summary({ phase: "reading", lastAction: "" }))).toBe("Reading")
        expect(actionText(summary({ phase: "editing", lastAction: "" }))).toBe("Editing")
        expect(actionText(summary({ phase: "running", lastAction: "" }))).toBe("Running")
        expect(actionText(summary({ phase: "testing", lastAction: "" }))).toBe("Checking")
        // The UI never says Thinking: there is no verb to fall back to.
        expect(actionText(summary({ phase: "thinking", lastAction: "" }))).toBe("")
    })
})

describe("phaseMark", () => {
    it("maps each phase to an existing icon, and thinking to none", () => {
        expect(phaseMark("reading")).toBe("bookOpen")
        expect(phaseMark("editing")).toBe("pencil")
        expect(phaseMark("running")).toBe("terminal")
        expect(phaseMark("testing")).toBe("activity")
        expect(phaseMark("thinking")).toBeNull()
    })
})

describe("nowLine", () => {
    it("working and recent: mark plus text, no suffix, no tip", () => {
        expect(nowLine(summary(), "working", NOW)).toEqual({
            kind: "working",
            mark: "pencil",
            text: "Editing store.ts",
            quiet: null,
            tip: undefined
        })
    })

    it("working at exactly the quiet threshold still has no suffix", () => {
        const line = nowLine(summary({ updatedAt: NOW - QUIET_MS }), "working", NOW)
        expect(line.kind === "working" && line.quiet).toBeNull()
        expect(QUIET_MS).toBe(20_000)
    })

    it("working and quiet past 20 s: last action plus ` · 35s`, never Thinking", () => {
        const line = nowLine(summary({ phase: "testing", lastAction: "Running npm test", updatedAt: NOW - 35_000 }), "working", NOW)
        expect(line).toEqual({
            kind: "working",
            mark: "activity",
            text: "Checking npm test",
            quiet: " · 35s",
            tip: "No tool call for 35s. Last action: Checking npm test."
        })
        expect(JSON.stringify(line)).not.toContain("Thinking")
    })

    it("an empty summary reads No tool calls yet, and the quiet rule does not fire at updatedAt 0", () => {
        const empty = summary({ edits: 0, commands: 0, reads: 0, files: 0, lastAction: "", updatedAt: 0 })
        expect(nowLine(empty, "working", NOW)).toEqual({ kind: "empty", flag: false })
        expect(nowLine(empty, "waiting", NOW)).toEqual({ kind: "empty", flag: true })
    })

    it("not working: Last: text with a flag for attention and waiting, no mark", () => {
        expect(nowLine(summary(), "attention", NOW)).toEqual({ kind: "last", flag: true, text: "Editing store.ts" })
        expect(nowLine(summary(), "waiting", NOW)).toEqual({ kind: "last", flag: true, text: "Editing store.ts" })
        expect(nowLine(summary(), "idle", NOW)).toEqual({ kind: "last", flag: false, text: "Editing store.ts" })
        expect(nowLine(summary(), "not-running", NOW)).toEqual({ kind: "last", flag: false, text: "Editing store.ts" })
        expect(nowLine(summary(), undefined, NOW)).toEqual({ kind: "last", flag: false, text: "Editing store.ts" })
    })

    it("not working keeps the Checking remap", () => {
        const s = summary({ phase: "testing", lastAction: "Running npm test" })
        expect(nowLine(s, "idle", NOW)).toEqual({ kind: "last", flag: false, text: "Checking npm test" })
    })
})

describe("noSummaryLine", () => {
    const TIP =
        "DevDeck shows activity once it can match this card to exactly one Claude Code transcript. It does not guess between two sessions that started in the same folder."

    it("names each absent-summary case differently", () => {
        expect(noSummaryLine(card(), "claude", "working")).toEqual({ text: "No agent started" })
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "codex", "working")).toEqual({
            text: "Activity is shown for Claude Code agents only"
        })
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "claude --continue", "working")).toEqual({
            text: "No transcript matched yet",
            tip: TIP
        })
    })

    it("drops yet once the agent is not working: a match is no longer expected to arrive", () => {
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "claude", "idle")).toEqual({ text: "No transcript matched", tip: TIP })
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "claude", undefined)).toEqual({ text: "No transcript matched", tip: TIP })
    })

    it("says the Claude-only line only while the agent works - a stopped card has its flag to say", () => {
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "codex", "waiting")).toBeNull()
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "codex", "not-running")).toBeNull()
        expect(noSummaryLine(card({ dispatchedAt: 5 }), "codex", undefined)).toBeNull()
    })

    it("an agent preset that no longer exists says so, rather than claiming it is not Claude Code", () => {
        expect(noSummaryLine(card({ dispatchedAt: 5 }), undefined, "working")).toEqual({
            text: "Activity unavailable: this card's agent is no longer known"
        })
    })
})

describe("cardFlag", () => {
    it("says what the card's agent IS in the strip's words", () => {
        expect(cardFlag("needs-you", "1m")).toEqual({ kind: "blocked", text: "needs you" })
        expect(cardFlag("waiting", "1m")).toEqual({ kind: "blocked", text: "waiting for you" })
    })
    it("names a stall and how long it has been silent", () => {
        expect(cardFlag("stalled", "2m")).toEqual({ kind: "stalled", text: "stalled · silent 2m" })
        expect(cardFlag("stalled", "")).toEqual({ kind: "stalled", text: "stalled" })
    })
    it("says not running when nothing is behind the card", () => {
        expect(cardFlag("not-running", "")).toEqual({ kind: "dead", text: "not running" })
    })
    it("adds nothing for a working or resting agent, or a card with no session", () => {
        expect(cardFlag("working", "")).toBeNull()
        expect(cardFlag("idle", "")).toBeNull()
        expect(cardFlag(undefined, "")).toBeNull()
    })
    it("relabels Jump when it would only land on a Start gate", () => {
        expect(jumpLabel("not-running")).toBe("Open to start")
        expect(jumpLabel("waiting")).toBe("Jump")
        expect(jumpLabel(undefined)).toBe("Jump")
    })
})

describe("tallySegments / tallyText", () => {
    it("Doing: files, commands, elapsed since dispatch; a null check is omitted", () => {
        const segs = tallySegments(summary(), "doing", NOW - 14 * 60_000, NOW)
        expect(tallyText(segs)).toBe("4 files edited  12 commands  running 14m")
        expect(segs.at(-1)).toEqual({ kind: "elapsed", text: "running 14m", tip: "Dispatched 14m ago" })
    })

    it("singular nouns at one", () => {
        const segs = tallySegments(summary({ files: 1, commands: 1 }), "doing", NOW - 1000, NOW)
        expect(tallyText(segs)).toBe("1 file edited  1 command  running <1m")
    })

    it("zeros are shown when a summary exists", () => {
        const segs = tallySegments(summary({ files: 0, commands: 0 }), "doing", NOW - 1000, NOW)
        expect(tallyText(segs)).toBe("0 files edited  0 commands  running <1m")
    })

    it("partial leads with at least", () => {
        const segs = tallySegments(summary({ partial: true }), "doing", NOW - 1000, NOW)
        expect(segs[0]).toEqual({ kind: "partial", text: "at least" })
        expect(tallyText(segs)).toBe("at least  4 files edited  12 commands  running <1m")
    })

    it("check passed and failed carry the result", () => {
        const passed = tallySegments(summary({ lastCheck: "passed" }), "doing", NOW - 1000, NOW)
        expect(passed.find((s) => s.kind === "check")).toEqual({ kind: "check", result: "passed", text: "check passed" })
        const failed = tallySegments(summary({ lastCheck: "failed" }), "doing", NOW - 1000, NOW)
        expect(tallyText(failed)).toBe("4 files edited  12 commands  check failed  running <1m")
    })

    it("Review/Done/Todo: no check run when null; elapsed is dispatch to last action", () => {
        const s = summary({ updatedAt: 1000 + 80 * 60_000 })
        const segs = tallySegments(s, "review", 1000, NOW)
        expect(tallyText(segs)).toBe("4 files edited  12 commands  no check run  took 1h 20m")
        expect(segs.at(-1)).toEqual({
            kind: "elapsed",
            text: "took 1h 20m",
            tip: "From dispatch to the agent's last recorded action"
        })
        expect(tallyText(tallySegments(s, "done", 1000, NOW))).toContain("no check run")
        expect(tallyText(tallySegments(s, "todo", 1000, NOW))).toContain("no check run")
    })

    it("Review omits elapsed when updatedAt is not after dispatch", () => {
        const segs = tallySegments(summary({ updatedAt: 0 }), "review", 1000, NOW)
        expect(segs.some((s) => s.kind === "elapsed")).toBe(false)
    })

    it("no dispatchedAt means no elapsed", () => {
        expect(tallySegments(summary(), "doing", undefined, NOW).some((s) => s.kind === "elapsed")).toBe(false)
    })
})

describe("stripTip", () => {
    it("lists action, counts, check and freshness; under 5 s is just now, never now ago", () => {
        const s = summary({ phase: "testing", lastAction: "Running npm test", lastCheck: "passed" })
        expect(stripTip(s, NOW)).toBe(
            "Checking npm test\n4 files edited (11 edits) · 12 commands · 30 reads\nLast check passed\nUpdated just now"
        )
    })

    it("says Updated Ns ago past five seconds, and adds the partial line", () => {
        const s = summary({ lastCheck: "failed", partial: true, updatedAt: NOW - 12_000 })
        expect(stripTip(s, NOW)).toBe(
            "Editing store.ts\n4 files edited (11 edits) · 12 commands · 30 reads\nLast check failed\nUpdated 12s ago\nCounts are a floor: the transcript was too large to read in full after a restart."
        )
    })

    it("no finished check, singular counts, and no Updated line before any action", () => {
        const s = summary({ lastAction: "", phase: "reading", edits: 1, files: 1, commands: 1, reads: 1, updatedAt: 0 })
        expect(stripTip(s, NOW)).toBe("Reading\n1 file edited (1 edit) · 1 command · 1 read\nNo test or build has finished")
    })
})

describe("forwardTip", () => {
    it("names the outcome when the switch is on and the card is in Todo", () => {
        expect(forwardTip(card({ column: "todo" }), true)).toBe("Move to Doing and start the agent")
        expect(forwardTip(card({ column: "todo", dispatchedAt: 5 }), true)).toBe(
            "Move to Doing. It already ran, so no agent starts."
        )
    })

    it("names the destination otherwise", () => {
        expect(forwardTip(card({ column: "todo" }), false)).toBe("Move to Doing")
        expect(forwardTip(card({ column: "doing" }), true)).toBe("Move to Review")
        expect(forwardTip(card({ column: "review", dispatchedAt: 5 }), true)).toBe("Move to Done")
    })
})

describe("backTip", () => {
    it("names the column the card goes back to", () => {
        expect(backTip(card({ column: "doing" }))).toBe("Move back to Todo")
        expect(backTip(card({ column: "review" }))).toBe("Move back to Doing")
        expect(backTip(card({ column: "done" }))).toBe("Move back to Review")
    })
})
