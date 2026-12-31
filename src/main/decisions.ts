// A permission prompt main is prepared to have answered from somewhere that is
// not this screen — today, a paired phone. Three properties do the work:
//
//   1. It is only minted for a session already flagged "attention"/"waiting".
//      This is main's copy of `promptFor`'s gate (missionTail.ts). The renderer
//      has always had it; main must not ship the capability without it.
//   2. It carries the answer tokens, so a remote client never supplies one.
//   3. It is bound to `tailHash` — the exact text the classifier read. Over a
//      phone link, minutes pass between the card being shown and the tap. If the
//      TUI redrew or somebody answered at the desk, the digit no longer means
//      what the card said, and we refuse rather than fire it blind.
import { detectApprovalBlock, promptRow } from "../shared/approval"
import { windowCut } from "../shared/tail"
import type { DecisionOption, DecisionSnapshot, DecisionView } from "../shared/decision"
import { getTail, isLivePty, isPasting, tailDigest, tailWindow, writePty } from "./pty"
import { agentAlive, type AgentPresence } from "./agentAlive"

/** The window the classifier reads. Same 16 lines the Overview has always read. */
const WINDOW = 16

export type RemoteOption = DecisionOption

/**
 * Main's full record of a decision. It extends `DecisionView` rather than
 * restating it, so what crosses the bridge is literally the same object — a
 * field renamed on one side becomes a typecheck error on the other instead of a
 * card that silently renders `undefined`. The three extra fields are main's own
 * bookkeeping — `termId` and `tailHash` are how a tap is matched back to a live
 * screen — and no surface reads them. A serializer writing to something outside
 * this machine should project to `DecisionView` explicitly rather than hand the
 * whole record over; the Electron bridge does not, because the renderer already
 * knows every terminal id it is asking about.
 */
export interface PendingDecision extends DecisionView {
    termId: string
    tailHash: string
    createdAt: number
}

const pending = new Map<string, PendingDecision>()
/** id -> termId, so forgetting a session forgets what it spent. */
const consumed = new Map<string, string>()
/**
 * The subset of `consumed` that was retired because the agent had exited
 * (`agentStillThere`), not answered - so a second tap says why, instead of
 * "Already answered" for a prompt nobody answered. Dropped with `consumed`.
 */
const exitedIds = new Set<string>()

/**
 * Where in each session's cleaned stream its last answer was sent:
 * termId -> absolute position (pty `tailWindow().end` at the moment of answer).
 *
 * The spent id above cannot keep an answered prompt down on its own. An id is a
 * hash of the whole 16-line window, so ONE new line under an answered menu (the
 * agent's "Done.", a shell prompt) gives a new id that was never spent - and
 * `clearDecision`, reached on every status change, drops the spent id anyway.
 * That is how an answered card came back live about 6 s later over an idle
 * shell (UX pass 7, item 1).
 *
 * So the rule is positional and ignores what the prompt says: a prompt is
 * offered only if EVERY row of it (question, each option row, the y/n line) was
 * drawn after the session's last answer. Anything drawn before was either the
 * prompt just answered or one the agent moved past. No signature is involved,
 * so text appended to a row cannot make an old prompt look new. Dropped only
 * when the session's stream restarts or the session is forgotten. The cost,
 * accepted: an agent that re-asks in place with no byte of redraw gets no card;
 * the session is still flagged and can be answered in its terminal.
 */
const answeredAt = new Map<string, number>()

/**
 * When each session last showed a numbered menu, kept apart from `pending`:
 * a refresh that lands mid-repaint clears `pending`, and the input guard
 * (`promptKind`) must not forget the menu with it. Dropped when the menu is
 * answered or the session forgotten; otherwise it lapses after MENU_GRACE_MS.
 */
const menuSeenAt = new Map<string, number>()
const MENU_GRACE_MS = 3000

/**
 * True when the prompt's top row (question, option 1 or the y/n line) began
 * before the session's last answer. The stream is linear, so a top row drawn
 * after the answer means every row under it was too.
 *
 * The row is found by COUNTING non-empty lines back from the end of the same
 * text the classifier read, never by searching for its text: `lastIndexOf(row)`
 * matched the row inside any later line that quoted it, so one new "3." row
 * carrying the spent question and options moved them all "after the answer"
 * and the answered menu came back live. A row that cannot be located is
 * treated as drawn before (refused).
 *
 * A stream that went backwards (a restart reset the tail) drops the record:
 * positions from the old stream mean nothing.
 */
function drawnBeforeAnswer(termId: string, linesFromTop: number): boolean {
    const at = answeredAt.get(termId)
    if (at === undefined) return false
    const w = tailWindow(termId)
    if (w.end < at) {
        answeredAt.delete(termId)
        return false
    }
    const start = nthLineStartFromEnd(w.text, linesFromTop)
    return start < 0 || w.end - (w.text.length - start) < at
}

/** Index in `text` where its n-th row (by `promptRow`, as the classifier counts) from the end starts, or -1. */
function nthLineStartFromEnd(text: string, n: number): number {
    if (n < 1) return -1
    const lines = text.split("\n")
    let start = text.length + 1
    for (let i = lines.length - 1; i >= 0; i--) {
        start -= lines[i].length + 1
        if (promptRow(lines[i]) && --n === 0) return start
    }
    return -1
}

export function decisionFor(termId: string): PendingDecision | null {
    return pending.get(termId) ?? null
}

/**
 * Forget everything about one session's decision — the live one and the record
 * of any it already spent.
 *
 * The spent record cannot be keyed off `pending` alone: `consumeDecision`
 * deletes the pending entry, so by the time a session is cleared there is
 * nothing left to look the spent id up by, and it would linger forever — a slow
 * leak, and worse, a later identical prompt on that session would be refused as
 * "consumed" when it is in fact a fresh question. Clearing is the only moment we
 * are told the screen is gone, so it is where the record is dropped.
 *
 * This does NOT weaken the once-only rule: an answered prompt is also held in
 * `answeredAt`, which a status change does not clear, so leaving attention and
 * coming back does not re-offer it. Only the prompt being drawn again does.
 */
export function clearDecision(termId: string): void {
    pending.delete(termId)
    for (const [id, owner] of consumed) {
        if (owner !== termId) continue
        consumed.delete(id)
        exitedIds.delete(id)
    }
}

/**
 * Forget a session entirely - its decision, its spent ids, and the prompts it
 * answered. For a session whose process ended: unlike `clearDecision`, which a
 * status change reaches, this is the only thing that drops `answeredAt`.
 */
export function forgetDecisions(termId: string): void {
    clearDecision(termId)
    answeredAt.delete(termId)
    menuSeenAt.delete(termId)
}

/**
 * Forget a session's decisions whenever a new process is spawned under its id.
 *
 * A restart resets the pty's stream position to 0, but `answeredAt` kept the
 * old stream's position: once the new stream passed it, a fresh prompt drawn
 * below it was judged "drawn before the answer" and never offered. Positions
 * from a previous process mean nothing, and neither does anything it spent.
 * pty.ts emits "spawn" synchronously, before the stream resets, so no refresh
 * can run between the two.
 */
export function forgetOnSpawn(events: { on(event: "spawn", listener: (d: { id: string }) => void): unknown }): void {
    events.on("spawn", (d) => forgetDecisions(d.id))
}

/**
 * Re-derive the pending decision for one session. Returns null — and forgets any
 * previous decision — when the session is not eligible or the prompt is gone.
 */
export function refreshDecision(
    termId: string,
    status: string,
    isAgent: boolean
): PendingDecision | null {
    if (!isAgent || (status !== "attention" && status !== "waiting")) {
        clearDecision(termId)
        return null
    }
    const tail = getTail(termId, WINDOW)
    const found = detectApprovalBlock(tail)
    if (!found) {
        clearDecision(termId)
        return null
    }
    const prompt = found.prompt
    if (prompt.kind === "menu") menuSeenAt.set(termId, Date.now())
    // Checked before the id, and not cleared by a status change: an answered
    // prompt still on screen must not come back whatever else was printed.
    if (drawnBeforeAnswer(termId, found.linesFromTop)) {
        pending.delete(termId)
        return null
    }
    const tailHash = tailDigest(termId, WINDOW)
    const prev = pending.get(termId)
    if (prev && prev.tailHash === tailHash) return prev

    // The whole digest, not a prefix of it: the id IS the screen binding, and
    // two screens that differ only near the end must not share an id.
    const id = "dec:" + termId + ":" + tailHash
    // Which also means an ANSWERED prompt whose screen has not changed re-derives
    // the id we just spent. Do not mint it again. Re-minting brought the card
    // back on the next 1s tick: harmless on the phone, where the second tap is
    // refused, but the desktop tile reads this same decision and its button
    // writes straight to the pty without consuming or re-checking the digest --
    // so the card that came back was answerable, unchecked, at the desk. Staying
    // null until the screen actually moves is what makes "answered once" hold on
    // both surfaces rather than only on the remote one.
    //
    // Nothing is cleared here: dropping the spent record is exactly what would
    // let this id be minted again. `clearDecision` drops spent ids when the
    // session leaves attention; `answeredAt` (checked above) is what keeps an
    // answered prompt from returning across that.
    if (consumed.has(id)) return null

    const decision: PendingDecision = {
        id,
        termId,
        kind: prompt.kind,
        question: prompt.question,
        tail,
        context: found.context,
        // The parse only knows the 16-line window it was handed. When the
        // context starts at the window's top, what was above it - rows outside
        // the window, or the rest of a line the character cap split - is
        // missing too, and the tile must say so rather than show a fragment
        // as if it were the whole line.
        contextCut:
            found.contextCut ||
            (found.context.length > 0 && windowCut(tailWindow(termId).text, tailWindow(termId).end, WINDOW)),
        tailHash,
        options: [
            { label: "Approve", send: prompt.approve },
            { label: "Deny", send: prompt.deny }
        ],
        createdAt: Date.now()
    }
    if (prev) consumed.delete(prev.id)
    pending.set(termId, decision)
    return decision
}

/**
 * What the classifier needs to know about a session. `RemoteSession` satisfies
 * it structurally, so main's session snapshot can be passed straight in without
 * this module having to know what a project or a tab is.
 */
export interface DecisionSubject {
    termId: string
    status: string
    isAgent: boolean
}

/** Re-derive every session's decision and return main's whole current answer. */
export function refreshAll(sessions: readonly DecisionSubject[]): DecisionSnapshot {
    const snapshot: DecisionSnapshot = {}
    for (const s of sessions) {
        const d = refreshDecision(s.termId, s.status, s.isAgent)
        if (d) snapshot[s.termId] = d
    }
    return snapshot
}

/**
 * How often main re-reads the screens, in ms.
 *
 * This exists because a status push is NOT sufficient, and reasoning that it
 * was is what made this a bug. store.ts's pty handler reads
 *
 *     if (agentStatus[id] !== "attention" || visible) setStatus(id, "working")
 *
 * so a session ALREADY flagged attention whose pane is not on screen takes no
 * status transition when more output arrives — and no transition means no
 * `mobile:sessions` push, means no re-derivation. That is not an edge case: it
 * is Mission Control's primary case, a background tile you are not looking at.
 * A cache refreshed only by pushes would keep serving the decision minted from
 * the PREVIOUS screen, arbitrarily long. The phone refuses a stale answer
 * because `consumeDecision` re-checks `tailHash`; the desktop's buttons now go
 * through the same check (`answerDecision`), but a stale cache would still show
 * them a question the agent is no longer asking.
 *
 * One second, because that is what the surface already assumed. Before main
 * owned classification, the Mission tile re-ran `detectApproval` over the live
 * tail on its own 1s render tick, so 1s is the freshness the desktop has always
 * had — this restores it rather than choosing something new. It is also not new
 * work: `refreshDecision` returns before touching a tail for anything that is
 * not an agent in attention/waiting, and the tile was doing exactly this scan,
 * at exactly this rate, for exactly these sessions. The sha256 in `tailDigest`
 * runs only when a prompt is actually on screen, which is rare and brief.
 *
 * Slower would be worse than it sounds: the whole window between the screen
 * changing and the refresh is time in which the desktop button sends a
 * keystroke meant for a question the agent has moved past. Faster buys nothing,
 * because no surface can render the answer sooner than its own 1s tick.
 */
export const REFRESH_MS = 1000

let timer: ReturnType<typeof setInterval> | undefined
/**
 * The ids of the last snapshot actually broadcast. A decision's id IS its
 * screen (`dec:<termId>:<tailHash>`), so identical ids mean identical content —
 * which makes this an exact, not approximate, change check, and lets the timer
 * stay quiet through the long stretches when nothing is happening.
 */
let lastKey: string | null = null

function snapshotKey(snapshot: DecisionSnapshot): string {
    return Object.keys(snapshot)
        .sort()
        .map((t) => snapshot[t].id)
        .join("|")
}

/**
 * Re-derive every session's decision and hand the result to `onChanged`.
 *
 * `force` is for a push the renderer made: it is asking, so it gets an answer
 * even when nothing changed. That is not a nicety — a renderer that reloaded
 * has an empty cache, and deduplicating its first push would leave it empty
 * until something on screen happened to change.
 */
export function publishDecisions(
    sessions: readonly DecisionSubject[],
    onChanged: (snapshot: DecisionSnapshot) => void,
    force = false
): DecisionSnapshot {
    const snapshot = refreshAll(sessions)
    const key = snapshotKey(snapshot)
    if (force || key !== lastKey) {
        lastKey = key
        onChanged(snapshot)
    }
    return snapshot
}

/**
 * Start re-deriving decisions on main's own clock, from whatever session list
 * `getSessions` returns. Idempotent: starting again replaces the timer rather
 * than running two.
 */
export function startDecisionRefresh(
    getSessions: () => readonly DecisionSubject[],
    onChanged: (snapshot: DecisionSnapshot) => void,
    intervalMs: number = REFRESH_MS
): () => void {
    stopDecisionRefresh()
    timer = setInterval(() => publishDecisions(getSessions(), onChanged), intervalMs)
    return stopDecisionRefresh
}

export function stopDecisionRefresh(): void {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
    lastKey = null
}

export type ConsumeResult =
    | { ok: true; send: string; termId: string }
    | { ok: false; reason: "unknown" | "consumed" | "not-an-option" | "moved-on" | "exited" }

export type AnswerResult =
    | { ok: true }
    | { ok: false; reason: "unknown" | "consumed" | "not-an-option" | "moved-on" | "pasting" | "wrong-session" | "not-running" | "exited" | "unverified" }

/**
 * The answer-time liveness gate, shared by the desk (`answerDecision`) and the
 * phone (server.ts `case "choice"`). Every path that writes a decision's keys
 * must pass it first: `consumeDecision` is synchronous and cannot.
 *
 * Why it exists: the agent can exit with its permission prompt still the last
 * thing on screen. The pty is still live (it is the shell), the screen digest
 * still matches, and every other check passes - so Approve typed `y` + Enter
 * or a digit into the bare shell, where cmd.exe runs a `y.bat` / `1.bat` the
 * repo planted. See agentAlive.ts for the signal and what it cannot see.
 *
 * Answers the probe's three states. Callers type only on "alive".
 *
 * On "gone" (positive evidence of a bare shell) the session's decision is
 * retired the way an answer retires it - spent id, `answeredAt` at the current
 * end - so the 1 s refresh does not re-mint the dead agent's card. Only a
 * prompt drawn after this moment is offered again, which is what a restarted
 * agent does. On "unknown" nothing is retired: the probe could not tell (a WSL
 * pane, a timeout), the agent may well be asking, and its card must stay.
 */
export async function agentStillThere(termId: string): Promise<AgentPresence> {
    let presence: AgentPresence = "unknown"
    try {
        presence = await agentAlive(termId)
    } catch {
        presence = "unknown"
    }
    if (presence === "gone") {
        const d = pending.get(termId)
        if (d) {
            consumed.set(d.id, termId)
            exitedIds.add(d.id)
        }
        pending.delete(termId)
        answeredAt.set(termId, tailWindow(termId).end)
    }
    return presence
}

/** The synchronous refusals `answerDecision` makes before and after its probe. */
function deskPrecheck(termId: string, decisionId: string): AnswerResult | null {
    const owner = decisionOwner(decisionId)
    if (!owner) return { ok: false, reason: "unknown" }
    if (owner !== termId) return { ok: false, reason: "wrong-session" }
    if (exitedIds.has(decisionId)) return { ok: false, reason: "exited" }
    // Before spending it: writePty drops keys for a process that has exited,
    // and a spent decision with nothing typed would read as "Sent".
    if (!isLivePty(owner)) return { ok: false, reason: "not-running" }
    return null
}

/**
 * The desktop's Approve / Deny: the same gate the phone's answer passes.
 *
 * The desktop button used to write its keys straight to the pty, so a digit
 * aimed at one screen was typed at whatever the agent asked next (a refresh
 * lags the screen by up to a second, and Live board's Focus re-sorts under
 * the pointer). Now it names the decision it showed; main refuses one that is
 * spent, belongs to another session, or whose screen has moved on, and writes
 * main's own copy of the keys. Synchronous from check to write, like the
 * phone's path in server.ts, so nothing can interleave. The one await - the
 * agent-liveness probe - comes before that block, and every check is re-run
 * after it.
 */
export async function answerDecision(termId: string, decisionId: string, send: string): Promise<AnswerResult> {
    const pre = deskPrecheck(termId, decisionId)
    if (pre) return pre
    // Only the session's live decision is worth a probe: any other id that got
    // past the precheck is spent, and `consumeDecision` refuses it below.
    if (pending.get(termId)?.id === decisionId) {
        const presence = await agentStillThere(termId)
        if (presence === "gone") return { ok: false, reason: "exited" }
        if (presence !== "alive") return { ok: false, reason: "unverified" }
    }
    // Everything again after the await, then synchronous from check to write:
    // the probe took real time, in which the screen may have moved, a paste
    // started or the decision been answered elsewhere.
    const again = deskPrecheck(termId, decisionId)
    if (again) return again
    if (isPasting(termId)) return { ok: false, reason: "pasting" }
    const r = consumeDecision(decisionId, send)
    if (!r.ok) return r
    writePty(r.termId, r.send)
    return { ok: true }
}

// Complete escape sequences a terminal sends as input: X10 mouse reports
// (ESC [ M + three raw bytes), every CSI - arrows, SGR mouse "ESC[<0;12;5M",
// focus "ESC[I", bracketed-paste markers "ESC[200~" - and SS3 keys ("ESC O A").
// Stripped before deciding whether keys answer a prompt: mouse reports carry
// digits, and an arrow followed by Enter is a common way to answer.
const INPUT_ESCAPES = /\x1b\[M[\s\S]{3}|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[@-~]/g

/**
 * The kind of prompt the session is showing: a fresh read of the window the
 * classifier reads, combined with the cached decision. The cache alone can be
 * a refresh behind (a y/n cached while a menu is drawn let a digit or an
 * upload path through); the fresh read alone misses a menu mid-redraw.
 */
function promptKind(termId: string): "menu" | "yesno" | null {
    // Fail closed, menu winning: a mid-redraw screen can read as nothing while
    // a menu is still pending. Over-counting only hides a card or refuses an
    // upload until the next refresh.
    const fresh = detectApprovalBlock(getTail(termId, WINDOW))?.prompt.kind ?? null
    if (fresh === "menu") menuSeenAt.set(termId, Date.now())
    const cached = pending.get(termId)?.kind ?? null
    const seen = menuSeenAt.get(termId)
    const recent = seen !== undefined && Date.now() - seen < MENU_GRACE_MS
    return fresh === "menu" || cached === "menu" || recent ? "menu" : (fresh ?? cached)
}

/**
 * Keys typed straight into a pane (the desktop terminal or the phone's
 * mirror), seen before they are written. When they answer the prompt on
 * screen, record it as answered exactly as `consumeDecision` would, so the
 * once-only rule also covers a prompt answered by hand: without this, only a
 * tap on a card set `answeredAt`, and a menu answered at the keyboard was
 * held down by nothing but the screen moving.
 *
 * Deliberately broad - for a menu any digit, Enter, Ctrl+C or Esc; for a y/n
 * prompt Enter or Ctrl+C - once complete escape sequences are removed.
 * Over-counting only hides a card until the agent draws a prompt again;
 * under-counting is the replay this exists to stop.
 */
export function noteTypedInput(termId: string, data: string): void {
    const kind = promptKind(termId)
    if (!kind) return
    const keys = data.replace(INPUT_ESCAPES, "")
    const answers = kind === "menu" ? /[0-9\r\x03\x1b]/.test(keys) : /[\r\x03]/.test(keys)
    if (!answers) return
    const d = pending.get(termId)
    if (d) consumed.set(d.id, termId)
    pending.delete(termId)
    menuSeenAt.delete(termId)
    answeredAt.set(termId, tailWindow(termId).end)
}

/**
 * The one way user-originated keys reach a pty (desktop pane, phone input,
 * phone upload's typed path): note whether they answer a prompt, then write.
 * A decision's own Approve/Deny goes through `answerDecision` instead.
 */
export function typeInto(termId: string, data: string): void {
    noteTypedInput(termId, data)
    writePty(termId, data)
}

/**
 * True when the session is showing any permission prompt (a numbered menu or a
 * y/n), by the same fail-closed reading `menuWaiting` uses. Text typed for
 * another purpose - a prompt built from a page - would answer it.
 */
export function promptWaiting(termId: string): boolean {
    return promptKind(termId) !== null
}

/**
 * True when the session is showing a numbered permission menu. Text typed for
 * some other purpose (an uploaded file's path, which carries a timestamp)
 * would select an option: the menu takes a digit as select-and-confirm.
 */
export function menuWaiting(termId: string): boolean {
    return promptKind(termId) === "menu"
}

export function consumeDecision(decisionId: string, send: string): ConsumeResult {
    if (exitedIds.has(decisionId)) return { ok: false, reason: "exited" }
    if (consumed.has(decisionId)) return { ok: false, reason: "consumed" }
    const d = [...pending.values()].find((p) => p.id === decisionId)
    if (!d) return { ok: false, reason: "unknown" }
    const option = d.options.find((o) => o.send === send)
    if (!option) return { ok: false, reason: "not-an-option" }
    if (tailDigest(d.termId, WINDOW) !== d.tailHash) return { ok: false, reason: "moved-on" }
    consumed.set(d.id, d.termId)
    pending.delete(d.termId)
    menuSeenAt.delete(d.termId)
    answeredAt.set(d.termId, tailWindow(d.termId).end)
    // `option.send`, not the `send` argument. The two are byte-identical - the
    // find above is an exact string match - but returning main's own copy makes
    // "the caller never writes a client-supplied string" true by construction
    // rather than true by an argument about `===`. The caller writing this to a
    // pty should not have to re-derive that argument to know it is safe.
    return { ok: true, send: option.send, termId: d.termId }
}

/**
 * Which session a decision id belongs to - live or already spent - or null if
 * main never minted it.
 *
 * This exists so a caller can authorize a tap BEFORE consuming it. Consuming
 * first and checking afterwards would let a device that is not allowed to answer
 * a prompt still burn it, and the once-only rule means burning it is permanent:
 * the person at the desk would see the card go away with nothing typed.
 *
 * `consumed` is searched too, and that is the point of keying it by termId: a
 * second tap on a spent decision must still resolve to a session, or the answer
 * to "who owns this?" would change from "t1" to "nobody" the instant it was
 * answered, and the honest "Already answered." would come back as the confusing
 * "That prompt is no longer on screen."
 */
export function decisionOwner(decisionId: string): string | null {
    const spent = consumed.get(decisionId)
    if (spent) return spent
    const d = [...pending.values()].find((p) => p.id === decisionId)
    return d ? d.termId : null
}
