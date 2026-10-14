import { describe, it, expect } from "vitest"
import { planResume } from "../src/renderer/src/resumePlan"

const t = (...ids: string[]): { sessionId: string; writtenSinceLaunch?: boolean }[] =>
    ids.map((sessionId) => ({ sessionId }))
/** A transcript something outside DevDeck has written to since launch (spec A2). */
const busy = (sessionId: string): { sessionId: string; writtenSinceLaunch: boolean } => ({
    sessionId,
    writtenSinceLaunch: true
})

describe("planResume", () => {
    it("resumes the pane's own conversation when one was recorded", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }, { termId: "p2", boundSessionId: "s-other" }],
            transcripts: t("s-other", "s-own", "s-ancient")
        })

        expect(plan).toEqual({ kind: "exact", sessionId: "s-own" })
    })

    it("takes the newest transcript when it is the only pane that could claim one", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: t("s-newest", "s-older")
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-newest" })
    })

    it("skips a conversation another pane has already claimed", () => {
        // p2 resumes s-newest exactly, so the only unbound pane takes what is left.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-newest" }],
            transcripts: t("s-newest", "s-older")
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-older" })
    })

    it("refuses to choose between two unbound panes in one repo", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2" }],
            transcripts: t("s-a", "s-b")
        })

        expect(plan).toEqual({ kind: "hold", reason: "ambiguous", candidates: ["s-a", "s-b"], claimed: [] })
    })

    it("lists a conversation open in another pane as claimed, not as a candidate (A1)", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2" }, { termId: "p3", boundSessionId: "s-open" }],
            transcripts: t("s-open", "s-a")
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "ambiguous",
            candidates: ["s-a"],
            claimed: [{ sessionId: "s-open", termId: "p3" }]
        })
    })

    it("holds with nothing to offer when the directory has no transcripts", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: []
        })

        expect(plan).toEqual({ kind: "hold", reason: "no-transcripts", candidates: [], claimed: [] })
    })

    it("holds when every transcript is already claimed by another pane, and says where", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-only" }],
            transcripts: t("s-only")
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "no-transcripts",
            candidates: [],
            claimed: [{ sessionId: "s-only", termId: "p2" }]
        })
    })

    it("holds when the preset cannot resume by id at all, even with a recorded id", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: false,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }],
            transcripts: t("s-own")
        })

        expect(plan).toEqual({ kind: "hold", reason: "no-support", candidates: [], claimed: [] })
    })

    it("treats a pane missing from the list as unbound rather than throwing", () => {
        const plan = planResume({
            termId: "ghost",
            canResumeById: true,
            panesInCwd: [{ termId: "p2", boundSessionId: "s-a" }],
            transcripts: t("s-a", "s-b")
        })

        // One unbound claimant (this one), one unclaimed transcript.
        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-b" })
    })

    it("will not silently resume its own conversation if something else is writing it (A2)", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }],
            transcripts: [busy("s-own")]
        })

        expect(plan).toEqual({ kind: "hold", reason: "in-use-elsewhere", candidates: ["s-own"], claimed: [] })
    })

    it("holds rather than inferring past a newest conversation that is in use elsewhere (A2)", () => {
        // Falling through to s-older would make "the most recent conversation
        // here" untrue, and the pane's own one may well be the busy one.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: [busy("s-newest"), { sessionId: "s-older" }]
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "in-use-elsewhere",
            candidates: ["s-newest", "s-older"],
            claimed: []
        })
    })

    it("ignores the written-since-launch flag on a conversation another pane claims", () => {
        // p2 resumed s-newest this run, so of course it has been written. It is
        // claimed, not foreign, and the sole claimant takes the next one.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-newest" }],
            transcripts: [busy("s-newest"), { sessionId: "s-older" }]
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-older" })
    })
})
