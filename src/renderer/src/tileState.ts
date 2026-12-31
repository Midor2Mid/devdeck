/**
 * What one Mission tile is saying right now, and the single action that answers
 * it. One chip per tile, FIRST MATCH WINS.
 *
 * Every state here is derived from something DevDeck knows exactly — a detected
 * prompt, a recorded exit code, a status, a timestamp, a count of paths — and
 * none of them from prose. This app has repeatedly shipped signals that lied (a
 * terminal title read as a bell, a one-second pause read as "finished", a stall
 * check that never fired) and each cost more trust than the signal was worth.
 * Parsing tool output for test failures would be the next one, and is cut.
 *
 * Pure and store-free: the caller passes the facts in, which is also what makes
 * the precedence testable without a renderer.
 */

import type { AgentStatus } from "./store"
import type { ApprovalPrompt } from "./approval"
import { isStalled, relTime } from "./missionTail"
import { FASTFAIL, codeHex, codeShort } from "./termExit"

export type TileActionKind = "approve" | "deny" | "reply" | "review"

/**
 * How loud the chip is. `attention` spends the accent and is reserved for the
 * states where the agent is blocked ON YOU; `warn` is the clay used for stalls;
 * `neutral` and `quiet` spend nothing. --ok and --danger are semantic (success,
 * destructive) and never stand in for the accent, so no state maps to them.
 */
export type TileTone = "attention" | "warn" | "neutral" | "quiet"

export type TileStateKind =
    | "needs-you"
    | "exited"
    /** A tab with no process behind it: restored, or waiting to be restarted. */
    | "not-running"
    | "asking"
    | "stalled"
    | "changed"
    /** The file check failed: not CHANGED, and explicitly not clean either. */
    | "unchecked"
    | "waiting"
    | "working"
    | "quiet"

export interface TileStateInput {
    /** The store's agent status for this session. */
    status: AgentStatus
    /** A permission prompt this session is blocked on — missionTail's promptFor. */
    prompt: ApprovalPrompt | null
    /** The code its process exited with, if it has exited. 0 is an exit. */
    exitCode: number | undefined
    /** When it last produced output (ms epoch), stamped at launch if never. */
    lastAt: number | undefined
    /**
     * Paths dirty now that were not dirty when the session started.
     *
     * Three values, because there are three facts. A `number` is a claim about
     * the tree. `null` is "we asked and could not find out" — the read failed —
     * and the tile must then neither say CHANGED nor let any chip read as
     * "nothing happened here". `undefined` is "nobody has asked yet", the gap of
     * one poll interval after mount, which is not a failure and must stay quiet.
     *
     * `0` used to absorb all three, which is why the board needed a module-level
     * `checkFailed` Set to say the second one out of band.
     */
    changedCount: number | null | undefined
    /** Is a board card or pipeline step actually waiting on this session? */
    awaited: boolean
    /** Is the session still on the grid (`!!termAgents[id]`)? */
    alive: boolean
    /**
     * The pane's `paneHold` entry: "resume" after a workspace restore,
     * "restart" after an exit, `undefined` when neither.
     *
     * The same fact `hasProcess` reads, and now the classifier's too. It was an
     * argument to that predicate alone, so the header could say "0 running"
     * while every tile under it still described a live agent.
     */
    held: "resume" | "restart" | undefined
    /**
     * Main refused an answer because the agent has exited (agentGone.ts): the
     * pane's shell lives on, the agent does not. Absent or false when no such
     * refusal is on record - the shell's own idle reading is then all we have.
     */
    agentGone?: boolean
}

export interface TileState {
    kind: TileStateKind
    /** The chip's text. Short enough to sit on one line of a dense tile. */
    chip: string
    /**
     * A glyph that differs per state. DESIGN.md requires state to read in FORM
     * as well as colour: --clay and --danger are a shade apart in Sumi and
     * Washi, and the tile has to stay legible in all 6 skins.
     */
    mark: string
    tone: TileTone
    /** Longer text for the tooltip, and for the question under NEEDS YOU. */
    detail?: string
    /** In render order. Empty for the states that cannot be answered. */
    actions: TileActionKind[]
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`

/** The exit chip: clean, fast-fail, or a code. */
function exited(code: number, changedCount: number | null | undefined): TileState {
    const hex = codeHex(code)
    // Review is the only action a dead process can still be given, and only if
    // it left something behind. Reply is meaningless: nothing is listening.
    //
    // `null` — we could not find out — offers it too. Withholding the only
    // remaining action because a `git status` failed is the app deciding there
    // is nothing to see on evidence it does not have.
    const actions: TileActionKind[] = changedCount == null || changedCount > 0 ? ["review"] : []
    if (code === 0) {
        return {
            kind: "exited",
            chip: "EXITED",
            mark: "□",
            tone: "quiet",
            detail: "The process exited cleanly.",
            actions
        }
    }
    if (code === FASTFAIL) {
        return {
            kind: "exited",
            chip: "EXITED · KILLED",
            mark: "□",
            tone: "warn",
            // The same cause termExit's notice names, minus the fix — the fix
            // is in the terminal, which is one click away and where you would
            // act on it.
            detail:
                `Killed before it could start (${code} / ${hex}) — on Windows this is ` +
                "usually antivirus terminating the shell. The terminal has the fix.",
            actions
        }
    }
    return {
        kind: "exited",
        // The dead bar's formatter: hex for a Windows status, so the chip and
        // the bar name one exit the same way.
        chip: `EXITED ${codeShort(code)}`,
        mark: "□",
        tone: "warn",
        detail: `The process exited with code ${code} (${hex}).`,
        actions
    }
}

/**
 * Resolve one tile's state. Order is the contract — see the spec's table.
 *
 * Wraps `baseTileState` with one rule that cuts across all of it: when the file
 * check FAILED (`changedCount === null`, as opposed to `undefined` for "not
 * asked yet"), no chip may read as "nothing happened here" and Review must stay
 * reachable. QUIET is the chip that reads that way, so it is replaced outright;
 * every other state keeps its more useful headline and gains the sentence and
 * the action. NEEDS YOU and ASKING are left alone: the tile is relaying a
 * question, and files are not what is being asked about.
 */
export function resolveTileState(i: TileStateInput, now: number): TileState {
    const st = baseTileState(i, now)
    // NOT RUNNING is left alone too: a restored session that has not started
    // this run has changed nothing, and a failed read about it (a folder that
    // is not a repository, most often) put Review on every idle tile.
    if (i.changedCount !== null || st.kind === "needs-you" || st.kind === "asking" || st.kind === "not-running")
        return st
    if (st.kind === "quiet") {
        return {
            kind: "unchecked",
            chip: "COULDN'T CHECK",
            mark: "?",
            tone: "quiet",
            detail: "Couldn't check for file changes since this session started.",
            actions: ["review"]
        }
    }
    return {
        ...st,
        detail: `${st.detail ? st.detail + " " : ""}Couldn't check for file changes.`,
        actions: st.actions.includes("review") ? st.actions : [...st.actions, "review"]
    }
}

function baseTileState(i: TileStateInput, now: number): TileState {
    // 0. Main has told us the agent is gone; the shell that hosted it is not.
    //    First, because every state below describes a live agent, and a
    //    prompt still on screen is the dead agent's last one. The exit chip's
    //    own form - quiet, because nothing failed that we know of.
    if (i.agentGone && i.exitCode === undefined && i.held === undefined) {
        return {
            kind: "exited",
            chip: "AGENT EXITED",
            mark: "□",
            tone: "quiet",
            detail: "The agent has exited, so there is no prompt to answer. Its shell is still open.",
            // As for any exit: Review if it left something behind, never Reply.
            actions: i.changedCount == null || i.changedCount > 0 ? ["review"] : []
        }
    }
    // 1. Blocked on you, and we know exactly what it asked.
    if (i.prompt) {
        return {
            kind: "needs-you",
            chip: "NEEDS YOU",
            mark: "●",
            tone: "attention",
            detail: i.prompt.question,
            actions: ["approve", "deny"]
        }
    }
    // 2. Dead outranks silent: `alive` below is true for a pane whose process
    //    died but whose tab is still open, so without this every corpse would
    //    also read as stalled.
    if (i.exitCode !== undefined) return exited(i.exitCode, i.changedCount)
    // 3. Nothing is running behind this tab, and there is no exit code to
    //    describe why: a pane restored from the last run, whose pty died with
    //    the previous process. Every state below is a claim about a RUNNING
    //    agent, and QUIET most of all - its own note says it "reads as nothing
    //    happened here", which is how a restart left three dead sessions
    //    looking idle while the panes behind them said "Restored from your last
    //    run." `hasProcess` could already answer this for the header's count;
    //    the classifier was simply never asked.
    if (i.held !== undefined) {
        return {
            kind: "not-running",
            chip: "NOT RUNNING",
            // Hollow, against exited's filled square: nothing is in there. The
            // chip has to read in FORM as well as tone across all six skins,
            // and "quiet" is the correct tone - a relaunch is not a failure.
            mark: "○",
            tone: "quiet",
            detail:
                i.held === "resume"
                    ? "Restored from your last run - it has no process yet. Open the session to start it."
                    : "Its process is gone. Open the session to start it again.",
            // No action here can be honest: nothing is listening, and a
            // restored session has no baseline, so it has no changes to review.
            actions: []
        }
    }
    // 4. It wants something, but nothing in the tail parses as a prompt we can
    //    answer with a keystroke. A sentence can still answer it.
    if (i.status === "attention") {
        return {
            kind: "asking",
            chip: "ASKING",
            mark: "◆",
            tone: "attention",
            detail: "Flagged for your attention, with no prompt we can answer for you.",
            actions: ["reply"]
        }
    }
    // 5. Silent, alive, and something is actually waiting on it.
    if (isStalled(i.lastAt, i.alive, i.awaited, now)) {
        const ago = relTime(now, i.lastAt)
        return {
            kind: "stalled",
            chip: `STALLED · silent ${ago}`,
            mark: "⋯",
            tone: "warn",
            detail: `No output for ${ago}, and something is waiting on this session.`,
            actions: ["reply"]
        }
    }
    // 6. It produced something you have not looked at. Above WORKING on
    //    purpose: work that exists is reviewable whether or not it is finished.
    //    A null count skips this rule rather than being read as 0: the tile
    //    makes no file claim at all when the read failed, instead of quietly
    //    asserting the tree is clean.
    if (typeof i.changedCount === "number" && i.changedCount > 0) {
        return {
            kind: "changed",
            chip: `CHANGED · ${plural(i.changedCount, "file")}`,
            mark: "▤",
            tone: "neutral",
            detail: `${plural(i.changedCount, "file")} changed since this session started.`,
            actions: ["review"]
        }
    }
    // 7. Finished a turn while you were looking elsewhere. Not a question and
    //    not a stall — the app's own soft signal that it is your move. Below
    //    CHANGED because reviewable work is the more useful thing to say, and
    //    NOT accent-toned: a live question is what the accent is saved for, and
    //    an accent on every agent that finished its turn is a light that never
    //    goes off.
    if (i.status === "waiting") {
        const ago = relTime(now, i.lastAt)
        return {
            kind: "waiting",
            chip: ago && ago !== "now" ? `WAITING ${ago}` : "WAITING",
            mark: "◇",
            tone: "neutral",
            // Not "finished a turn" — the app cannot know that. All it observed
            // is silence past the idle threshold, and the chip above already
            // says how long. State the observation, not the inference.
            detail: "Quiet since its last output — it is not doing anything right now.",
            actions: ["reply"]
        }
    }
    // 8. Mid-turn. Nothing to decide.
    if (i.status === "working") {
        return { kind: "working", chip: "WORKING", mark: "▶", tone: "neutral", actions: [] }
    }
    // 9. The resting state of an agent that finished and handed back to you.
    const ago = relTime(now, i.lastAt)
    return {
        kind: "quiet",
        chip: ago && ago !== "now" ? `QUIET ${ago}` : "QUIET",
        mark: "–",
        tone: "quiet",
        actions: []
    }
}

/**
 * Does this session have a process behind it?
 *
 * The header used to answer this with `sessions.length`, which counts TABS.
 * Restoring a workspace stamps `paneHold = "resume"` on every agent pane and
 * starts nothing, so five restored sessions read "5 running" while each pane
 * said, honestly, "Restored from your last run."
 *
 * `alive` is deliberately not the input: it is true for "a pane whose process
 * died but whose tab is still open" (see the note in `baseTileState`), so it
 * means "this tab is an agent", not "this agent is running". Two facts do
 * establish a process — it has not exited, and it is not being held for a
 * resume or a restart — and those are what this reads.
 *
 * `held` is the pane's `paneHold` entry: "resume" after a workspace restore,
 * "restart" after an exit, `undefined` when neither.
 */
export function hasProcess(
    i: Pick<TileStateInput, "exitCode">,
    held: "resume" | "restart" | undefined
): boolean {
    if (i.exitCode !== undefined) return false
    return held === undefined
}

/**
 * The facts a want is read off.
 *
 * Named, rather than spelled out at both signatures, so `wantKind` and
 * `wantsYou` cannot drift apart by one field - which is the whole class of bug
 * they exist to close, one level down.
 */
export type WantInput = Pick<
    TileStateInput,
    "status" | "prompt" | "exitCode" | "lastAt" | "awaited" | "alive" | "held" | "agentGone"
>

/** The three ways a session can want you, in the order the app follows them. */
export type WantKind = "attention" | "stalled" | "waiting"

/**
 * A want's place in the follow order.
 *
 * THE STALL RULING. `wantsYou` has always counted a stall and `jumpToPending`
 * could never find one - it filtered raw `waiting|attention`, and a stall
 * carries neither - so the deck bar's control offered a door that was not
 * there. The ruling is that a stalled session IS jumpable, and that a stall
 * sits between `attention` and `waiting`.
 *
 * The order is not invented here. It is read off `resolveTileState`'s own
 * precedence, where ASKING (rule 4) already precedes STALLED (rule 5) and
 * STALLED already precedes WAITING (rule 7). A private priority inside one
 * surface is how two surfaces come to describe the same sessions differently -
 * see `tabDotStatus`'s note, one module over, for the same argument.
 *
 * Why that order is also right on its merits:
 *
 *   - `attention` is the agent naming what it needs, and one keystroke answers
 *     it. A session that is asking AND silent is reported as the question: the
 *     silence is real, but it is not the useful sentence, and demoting a live
 *     question to "stalled" would bury the one state the accent is saved for.
 *   - A stall is silence PLUS an expectation DevDeck itself recorded - a card
 *     in `doing`, a live pipeline step (`awaitedTermIds`). Work has stopped
 *     with something waiting on it, which is strictly worse than a hand-back.
 *   - `waiting` is the resting state of an agent that finished its turn. Real,
 *     and the quietest of the three.
 *
 * WHY NOT `missionTail.RANK`. That ladder ranks the four DERIVED STATUSES and
 * is keyed on `DeckKeyStatus`. A stall is not one of them: it is `isStalled`'s
 * reading of wall-clock silence, the status underneath it is whatever the agent
 * last did (usually `waiting`), and adding it there would mean inventing a
 * fifth status - exactly what `deck.ts` refuses to do for `not-running`. This
 * is that ladder restricted to the three states that can want you, with the
 * stall inserted where the classifier already puts it, and `tests/deck.test.ts`
 * asserts the two orders stay consistent.
 */
const WANT_RANK: Record<WantKind, number> = { attention: 0, stalled: 1, waiting: 2 }

/** Where a want sits in the follow order, as a number. Lower is sooner. */
export const wantRank = (kind: WantKind): number => WANT_RANK[kind]

/**
 * WHY this session wants you, or `null` when it does not.
 *
 * The one predicate behind the deck bar's count, the Windows taskbar badge and
 * Ctrl+Shift+J. `wantsYou` is this, read as a boolean; the jump is this, read
 * as a ladder. That is the point: the count and the click were two filters over
 * the same word, and they disagreed - the count counted a stall the click could
 * not find, so the control reported a door and then reported that there wasn't
 * one. One function cannot disagree with itself.
 *
 * ORDER OF THE TESTS, and each one is load-bearing:
 *
 *   1. No process behind the tab - nothing in there wants anything. Through
 *      `hasProcess`, the single derivation the dot, the "N running" header and
 *      this count all read.
 *   2. A stall is read BEFORE `seen`, because `seen` may not dim one. `seen` is
 *      event-scoped for the two hand-over states (granted against a transition,
 *      cleared by `setStatus` on the next one); a stall arrives with no
 *      transition at all, so nothing would ever clear the acknowledgement and
 *      dimming it would mean forgetting a stuck agent silently, for as long as
 *      it stays stuck.
 *   3. `attention` (or a prompt, which is the same state with words we can
 *      answer) outranks the stall reading - see WANT_RANK.
 *
 * A DECLARED HAND-OVER CAN STALL, and that is deliberate. A declaration is the
 * agent's statement about its own turn; `awaited` is DevDeck's own record that
 * something is still expected of it. Those are two different facts, and letting
 * a hook silence the second would let an agent mark its own homework - a card
 * left in `doing` would go quiet forever with nothing ever saying so. Nothing
 * here is spent by it either, which is the declared axis's own invariant: this
 * returns "stalled" while `agentStatus` keeps the declared `waiting`, so only
 * the user acting or a newer declaration still spends the declaration. A
 * declared `attention` is never demoted - test 3 above takes it first.
 */
export function wantKind(i: WantInput, now: number, seen = false): WantKind | null {
    // An agent main reported gone wants nothing: the shell left behind is not
    // waiting for you, whatever its silence reads as.
    if (!hasProcess(i, i.held) || i.agentGone) return null
    const stalled = isStalled(i.lastAt, i.alive, i.awaited, now)
    if (!stalled && seen) return null
    if (i.status === "attention" || i.prompt) return "attention"
    if (stalled) return "stalled"
    if (i.status === "waiting") return "waiting"
    // Reachable: a stall-free, unacknowledged session that is `idle` or
    // `working` wants nothing, which is most of them.
    return null
}

/**
 * What one session IS, in the words every summary of it uses.
 *
 * THE ONE CLASSIFICATION behind the deck strip's count, Mission's headline
 * sentence and the deck bar's wants-you number (through `wantKind` above). In
 * one frame those used to give four verdicts for one blocked session: the tile
 * said NEEDS YOU because a prompt was parsed, the strip counted the raw status
 * and said "waiting for you", the sentence said "possibly waiting", and the bar
 * excluded it as seen. Each read different facts. They now all read this, and
 * differ only in which verdicts they choose to count.
 *
 * `seen` is deliberately not an input, for the reason `wantsYou` gives: what a
 * session IS may not depend on whether you looked at it. Counts apply `seen`
 * on top (`tallySession`).
 *
 * Order is `wantKind`'s, extended with the two states that want nothing:
 * no process, then a question (a bell or a parsed prompt - both are the agent
 * asking, and neither is a guess), then a stall, then a hand-back, then work.
 */
export type Verdict = "not-running" | "needs-you" | "stalled" | "waiting" | "working" | "idle"

export function sessionVerdict(i: WantInput, now: number): Verdict {
    if (!hasProcess(i, i.held) || i.agentGone) return "not-running"
    if (i.status === "attention" || i.prompt) return "needs-you"
    if (isStalled(i.lastAt, i.alive, i.awaited, now)) return "stalled"
    if (i.status === "waiting") return "waiting"
    return i.status === "working" ? "working" : "idle"
}

/** One session as every summary counts it: what it is, and whether it nags. */
export interface SessionTally {
    verdict: Verdict
    /** `wantKind`'s answer - non-null exactly when the bar counts this session. */
    want: WantKind | null
}

/**
 * The pair the strip, the sentence and the bar are built from. `want` is
 * `wantKind` itself rather than a re-derivation from the verdict, so the bar's
 * number and the strip's cannot differ by one rule (a seen question that has
 * also gone silent still nags, as a stall would).
 */
export function tallySession(i: WantInput, now: number, seen: boolean): SessionTally {
    return { verdict: sessionVerdict(i, now), want: wantKind(i, now, seen) }
}

/**
 * Does this session want something from you?
 *
 * The ONE predicate behind every "who wants you" count in the frame — the deck
 * bar's flag and Mission's header both read it, because two numbers for one
 * question, 200px apart, disagreeing by construction is a defect this app has
 * already fixed once.
 *
 * `seen` is a third ARGUMENT rather than a field on the input, and that is the
 * point: `resolveTileState` takes the input, so a field there could be read by
 * the classifier and would put a visibility-derived fact back into what a
 * session IS. As an argument to this predicate alone, it structurally cannot.
 *
 * Deliberately over the raw facts rather than the resolved chip kind. A
 * `waiting` session that has also changed files resolves to CHANGED — the more
 * useful single label for a tile — but it still wants you, and the deck bar has
 * no changed count with which to agree. Counting off the kind could therefore
 * never match; counting off the facts can.
 *
 * ACKNOWLEDGEMENT DIMS THE NAG, NOT THE STATE (the owner's ruling). A session
 * you have looked at and deliberately left drops out of this count while its
 * dot goes on reporting `waiting` / `attention` — `seen` is read here and by
 * one CSS class, and nothing anywhere rewrites the status. Both halves are
 * required: rewriting the state was the original bug (a glance erased the `!`
 * forever), and counting a session you have already acknowledged is the nag
 * that made the deck's flag worth ignoring.
 *
 * Until 2026-09-08 this predicate exempted `attention` and `prompt` from
 * `seen` on the argument that looking at a question does not answer it. True,
 * and beside the point: nothing here claims it was answered. The cost was that
 * `projectSessionCounts` (deck.ts) already honoured the ruling, so the switcher
 * card and the deck flag disagreed about the same word — which is the defect
 * this predicate exists to make impossible.
 *
 * Every rule above now lives in `wantKind`, and this is that answer read as a
 * boolean. The signature and the behaviour are unchanged; what changed is that
 * the jump reads the same function instead of a second filter over the same
 * word, so the count can no longer promise a door the click cannot open.
 */
export function wantsYou(i: WantInput, now: number, seen = false): boolean {
    return wantKind(i, now, seen) !== null
}
