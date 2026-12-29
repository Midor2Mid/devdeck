/**
 * Correlating a declared attention signal to a DevDeck session.
 *
 * A hook arrives OUT OF BAND. Every other fact DevDeck has about a session came
 * up its own pty, where the id is the channel; this one arrives on a socket from
 * an HTTP client that has to say which session it is talking about. Getting that
 * wrong attributes a question to the wrong agent, which is worse than not
 * knowing: the user goes to the pane DevDeck named, finds nothing waiting, and
 * the one claim this product makes is now a claim they have personally seen fail.
 * So every rule here either resolves to exactly one live session or resolves to
 * none, and "none" is reported rather than guessed at.
 *
 * WHAT THE TOKEN IS AND IS NOT. The bearer check happens upstream, in
 * `mcpserver.ts`, against the same constant-time `tokenOk` the remote server
 * uses; that is the trust boundary, and anything holding the token can already
 * call DevDeck's MCP tools. The session matching below is ADDRESSING, not a
 * second security boundary, and it is written down that way so nobody later
 * mistakes it for one. What keeps a token-holder from doing damage through this
 * route is that the route has no damaging capability: it sets a UI state and
 * writes nothing to a pty, ever (`tests/attentionHook.test.ts` records pty
 * writes and asserts the absence, because a no-op mock cannot show it).
 *
 * NOTHING LEAVES THE MACHINE. This module receives; it has no client, no
 * request, no socket of its own. That is scanned for, not asserted — see the
 * egress scan in `tests/attentionHook.test.ts`.
 */
import {
    CONTEXT_RESET_SOURCES,
    parseHook,
    type DeclaredSignal,
    type HookFact,
    type MatchedBy,
    type ParsedHook,
    SESSION_HEADER
} from "../shared/attention"
import { sameDir } from "../shared/paths"

/** One live pty, as the correlator needs to see it. */
export interface LiveSession {
    id: string
    /** The cwd the pty was actually spawned into, resolved. */
    cwd: string
    /** The agent preset this session runs, if any. Plain shells have none. */
    agentId?: string
}

export interface AttentionDeps {
    /** Live ptys, read fresh per hook — a session can die between two events. */
    liveSessions: () => LiveSession[]
    /** Hand the signal to the renderer. */
    emit: (signal: DeclaredSignal) => void
    /** Injected so the stamp is testable. */
    now?: () => number
    /**
     * Persist that a pane is having this CLI conversation, so a later launch can
     * resume it by id. Injected rather than imported: this module must stay free
     * of `electron` to remain unit-testable, and the store behind it is not.
     * Optional, so a test that does not care need not supply it.
     */
    recordSession?: (termId: string, cliSessionId: string, cwd: string, agentId: string) => void
    /**
     * Hand a non-state fact (session start, sub-agent start/stop) to the
     * renderer. Optional so the existing deps keep compiling; absent means the
     * fact is dropped, which costs a display and claims nothing.
     */
    emitFact?: (fact: HookFact) => void
}

let deps: AttentionDeps = { liveSessions: () => [], emit: () => {} }

export function setDeps(d: AttentionDeps): void {
    deps = d
}

/**
 * CLI session id -> DevDeck session id, learned from an exact match.
 *
 * Why this exists. The exact channel is an env var DevDeck put into the pty and
 * the hook config interpolates into a header — but a user can configure the
 * hook without the header (an older DevDeck's docs, a hand-written settings
 * file, a matcher copied from a blog post), and a pane whose shell was already
 * running when the server started has no `DEVDECK_SESSION` in its environment at
 * all. In those cases the FIRST event that does match exactly teaches this map,
 * and every later event in the same CLI session inherits that exactness for
 * free. It never upgrades a guess: only a `session-env` match writes here.
 *
 * Bounded, and self-cleaning at read time rather than on a pty-exit hook: a
 * binding whose DevDeck session is no longer live is dropped when it is next
 * looked up, so nothing has to remember to unregister. A hook for a dead
 * session then falls through to the cwd rule and, normally, to "unmatched" —
 * which is the honest answer.
 */
const bindings = new Map<string, string>()
const MAX_BINDINGS = 200

/**
 * Panes that have proven themselves with their own per-pane credential this
 * run. Once a pane has, a hook on the SHARED token naming it may no longer write
 * its resume target: that token is held by every agent pane, so such a hook can
 * come from any of them, and the resume target is a conversation DevDeck later
 * opens unattended (security re-review, Minor 1). A pane that never proved
 * itself - the manual setup - keeps recording from the shared token as before.
 * Pruned at read time like `bindings`: a dead pane's entry is dropped when next
 * consulted, and the set is bounded by live panes in practice.
 */
const provenPanes = new Set<string>()

/** Test seam: the map outlives a module import, so a case could leak into the next. */
export function __resetBindingsForTest(): void {
    bindings.clear()
    provenPanes.clear()
}

function bind(cliSession: string, termId: string): void {
    if (bindings.get(cliSession) === termId) return
    bindings.delete(cliSession)
    bindings.set(cliSession, termId)
    // Insertion-ordered, so the oldest binding is the first key.
    while (bindings.size > MAX_BINDINGS) {
        const oldest = bindings.keys().next()
        if (oldest.done) break
        bindings.delete(oldest.value)
    }
}

/**
 * Compare two cwds the way the filesystem this ships on does.
 *
 * Windows-first: paths differ in separator (`C:\repos\x` from a PowerShell pane,
 * `C:/repos/x` from the same CLI under Git Bash) and in case, and both spellings
 * name one directory. Not `realpath`: this is a comparison between two strings
 * DevDeck and a CLI each produced for the same pane, not a decision about
 * whether a path is allowed — no filesystem call belongs on the hook path.
 */
// The function itself lives in src/shared/paths.ts (promoted 2026-09-14: this
// was the third copy of one expression, and the identity it computes decides
// which pane a hook belongs to). The doc above is why it is a string comparison
// and not a realpath, which is still true and still load-bearing here.

export interface Attribution {
    termId: string | null
    matchedBy: MatchedBy
}

/**
 * Which DevDeck session is this hook about?
 *
 * Three rules, strongest first, and every one of them ends at a session that is
 * LIVE right now:
 *
 *  1. `session-env` — the hook sent back the id DevDeck put in its environment
 *     (`X-DevDeck-Session`, or `devdeck_session` in the body for a wrapper that
 *     cannot set headers). Exact by construction; there is nothing to infer.
 *  2. `cli-session` — this CLI session id was bound by an earlier rule-1 match.
 *     Exact, inherited.
 *  3. `cwd` — the reported directory matches exactly ONE live agent session.
 *     Still not an inference about behaviour: it is an addressing lookup with a
 *     uniqueness proof attached, and the proof is the whole point. DevDeck's
 *     premise is several agents in one repo, so this rule refuses the moment
 *     there are two — a coin-flip between two live agents is precisely the
 *     mis-attribution this module exists to avoid.
 *
 * Otherwise `null`, and the caller says so out loud.
 */
export function attribute(hook: ParsedHook, headerSession: string, proven: string | null = null): Attribution {
    const live = deps.liveSessions()
    const liveById = new Map(live.map((s) => [s.id, s]))

    // Rule 0, and it ends the lookup either way: the bearer was this session's
    // OWN credential (mcpserver.ts `hookTokenFor`), so the session is a proven
    // fact, not a claim. Nothing in the body, the cwd or a binding may
    // redirect it - and if that session is gone, the answer is "none", never a
    // fallback to a rule a forger could steer.
    if (proven) {
        const own = liveById.get(proven)
        if (!own) return { termId: null, matchedBy: "none" }
        provenPanes.add(proven)
        if (hook.sessionId) {
            bind(hook.sessionId, proven)
            if (own.agentId) deps.recordSession?.(proven, hook.sessionId, own.cwd, own.agentId)
        }
        return { termId: proven, matchedBy: "session-token" }
    }

    for (const id of provenPanes) if (!liveById.has(id)) provenPanes.delete(id)

    const claimed = headerSession.trim() || hook.declaredSession || ""
    if (claimed && liveById.has(claimed)) {
        if (hook.sessionId) {
            bind(hook.sessionId, claimed)
            // Only here. The `cli-session` rule below is inherited exactness and
            // the `cwd` rule is an addressing lookup; neither is a fact about
            // which conversation this pane owns, and writing either one would
            // turn a guess into a command we later run unattended.
            const live = liveById.get(claimed)
            if (live?.agentId && !provenPanes.has(claimed)) {
                deps.recordSession?.(claimed, hook.sessionId, live.cwd, live.agentId)
            }
        }
        return { termId: claimed, matchedBy: "session-env" }
    }

    if (hook.sessionId) {
        const bound = bindings.get(hook.sessionId)
        if (bound && liveById.has(bound)) return { termId: bound, matchedBy: "cli-session" }
        // The binding names a session that is gone. Drop it here rather than
        // wiring a pty-exit listener: a stale binding must never resolve, and
        // this is the only place that would notice.
        if (bound) bindings.delete(hook.sessionId)
    }

    if (hook.cwd) {
        // Agent sessions only. A shell pane sharing the repo is not a candidate
        // for "which agent asked this", and counting it would make an otherwise
        // unique match ambiguous — refusing a hook because a plain terminal
        // happened to be open in the same folder is the wrong failure.
        // `.trim()` at the call site rather than inside the shared normaliser: a
        // hook's cwd arrives off the wire and can carry whitespace, which is a
        // fact about THIS input, not about what makes two directories the same.
        // Trimming first is exactly what the private copy this replaced did.
        const inDir = live.filter(
            (s) => s.agentId && sameDir(s.cwd.trim(), (hook.cwd as string).trim())
        )
        if (inDir.length === 1) return { termId: inDir[0].id, matchedBy: "cwd" }
    }

    return { termId: null, matchedBy: "none" }
}

/**
 * What the route tells the client, in a header. Never in a body — see below.
 *
 * `context-reset` is `ignored` with a reason: nothing was painted and nothing
 * was declared, but the event was understood as a `/clear` or a compaction
 * rather than merely unmapped. It is a separate word because "DevDeck did not
 * know what this was" and "DevDeck knew exactly what this was and it declares
 * no state" are different facts, and collapsing them is how the next reader
 * concludes the wiring is broken.
 */
export type HookOutcome =
    | "accepted"
    | "unmatched"
    | "ignored"
    | "context-reset"
    | "invalid"

/**
 * Take one hook body. Returns the outcome for the response header only.
 *
 * THE OUTCOME NEVER GOES IN A RESPONSE BODY, and that is not style. Claude Code
 * feeds an HTTP hook's response back through the same output contract as a
 * command hook's stdout, and for several events (`UserPromptSubmit`,
 * `SessionStart`, and per the current reference page `Stop`/`SubagentStop`) that
 * output is ADDED TO THE MODEL'S CONTEXT. A route that answered `{"ok":true}`
 * would be injecting text into the agent it is supposed to be observing, and a
 * route that answered `{"error":...}` would be injecting DevDeck's internal
 * state. An empty body cannot be injected on any vendor, under any flag, so the
 * route sends none — `mcpserver.ts` holds that half.
 */
export function ingest(raw: unknown, headerSession: string, proven: string | null = null): HookOutcome {
    const parsed = parseHook(raw)
    if (parsed.kind === "invalid") return "invalid"
    const at = (deps.now ?? Date.now)()

    if (parsed.kind === "ignored") {
        // Accepted, and silent on the STATUS axis — but run through `attribute`
        // anyway, FOR THE BINDING (and for the non-state facts below). `SessionStart` is the event that earns this:
        // it declares nothing to paint, it arrives first, and it carries the
        // exact header, so binding here is what lets every later event of the
        // run correlate even if the header goes missing.
        const where = attribute(
            { state: "working", event: parsed.event, sessionId: parsed.sessionId, cwd: parsed.cwd },
            headerSession,
            proven
        )
        // Facts, not states. A sub-agent event is ATTRIBUTED like any signal and
        // reported as `accepted`/`unmatched`, because it was understood; it just
        // writes nothing to `agentStatus` (see `subagent` in shared/attention.ts).
        if (parsed.subagent) {
            if (!where.termId || where.matchedBy === "none") return "unmatched"
            deps.emitFact?.({
                termId: where.termId,
                kind: parsed.subagent.phase === "start" ? "subagent-start" : "subagent-stop",
                matchedBy: where.matchedBy,
                at,
                subagentId: parsed.subagent.id,
                subagentType: parsed.subagent.type
            })
            return "accepted"
        }
        // `SessionStart` is the earliest proof a pane is hooked, and a Board card
        // needs that proof BEFORE the first turn ends: from then on its move to
        // Review waits on a declared Stop instead of the quiet timer. The outcome
        // below is unchanged - still `ignored`/`context-reset`.
        if (parsed.event === "SessionStart" && where.termId && where.matchedBy !== "none") {
            deps.emitFact?.({ termId: where.termId, kind: "session-start", matchedBy: where.matchedBy, at })
        }
        // O1. A `/clear` (and its automatic cousin, a compaction) has always
        // arrived here correlated to the right pane and been thrown away with
        // the rest of `SessionStart`. It is now named.
        //
        // It stops at the outcome, and that is the decision rather than an
        // unfinished half of one. A cleared session is not asking for anything,
        // so it must not reach `wantKind` — the count means "these are asking",
        // and a fourth kind would make the deck bar, the taskbar badge and
        // Ctrl+Shift+J all start answering with sessions that want nothing.
        // Nor can it ride the declared axis: `DeclaredState` is
        // attention|waiting|working and a context reset is none of the three,
        // so emitting one would have to invent a state — the phantom-attention
        // bug this same change is fixing, rebuilt on a different field.
        //
        // What a reset should LOOK like, if anything, is a design decision that
        // wants a recorded session behind it. This records the fact honestly
        // and paints nothing, which is the only half that can be gotten right
        // without one.
        return parsed.source && CONTEXT_RESET_SOURCES.includes(parsed.source)
            ? "context-reset"
            : "ignored"
    }

    const { termId, matchedBy } = attribute(parsed.hook, headerSession, proven)
    deps.emit({
        termId,
        state: parsed.hook.state,
        matchedBy,
        at,
        event: parsed.hook.event,
        message: parsed.hook.message,
        sessionId: parsed.hook.sessionId,
        transcriptPath: parsed.hook.transcriptPath,
        cwd: parsed.hook.cwd,
        background: parsed.hook.background
    })
    return termId ? "accepted" : "unmatched"
}

/** The header name the route reads the claimed session from. */
export const HOOK_SESSION_HEADER = SESSION_HEADER
