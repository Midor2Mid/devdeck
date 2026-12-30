import type { AgentStatus, AnySession } from "./store"
import { hasProcess } from "./tileState"

export interface DeckStrip {
    projectId: string
    projectName: string
    /** Agent sessions in this project (plain shells are excluded upstream). */
    keys: AnySession[]
    /** True when keys should render compressed (dot + badge, name hidden). */
    compressed: boolean
}

/**
 * What a deck key's status dot is allowed to say.
 *
 * `not-running` is deliberately NOT an `AgentStatus` and nothing sets it: it is
 * DERIVED, from the same two facts `hasProcess` reads. A fifth status in the
 * store would be a second answer to "is there a process behind this tab", and
 * two answers to one question, on two surfaces, is the defect being closed
 * here.
 */
export type DeckKeyStatus = AgentStatus | "not-running"

/**
 * The status one deck key renders — the session's own status, unless there is
 * no process behind it.
 *
 * The deck was the half of this that never got fixed. Mission's classifier
 * gained the rule (`tileState.ts`, rule 3: no exit code but a `paneHold` means
 * NOT RUNNING), and its header already counted "N running" off `hasProcess` —
 * but a restored key kept painting `status-idle`, the RESTING FORM OF A LIVE
 * AGENT, while the pane behind it said "Restored from your last run." qa saw
 * the same session read as quiet-and-fine on both surfaces after a restart.
 *
 * So this calls `hasProcess` rather than re-deriving: one predicate, and the
 * count, the chip and the dot cannot drift apart again.
 *
 * Exited and held collapse into ONE deck form on purpose. Mission has room for
 * words and says which (`EXITED 1` vs `NOT RUNNING`); a 6px dot does not, and
 * the fact a glance needs is the one they share — nothing is running in there.
 */
export function deckKeyStatus(
    status: AgentStatus,
    exitCode: number | undefined,
    held: "resume" | "restart" | undefined
): DeckKeyStatus {
    return hasProcess({ exitCode }, held) ? status : "not-running"
}

/**
 * Is there a process behind this key?
 *
 * The derived-status form of `hasProcess`, for the surfaces that hold a
 * `DeckKeyStatus` rather than the three raw facts - and deliberately the ONLY
 * such form, because "can I still act on this session" was being answered
 * ad hoc: the composer offered a dead session as a send target and pre-selected
 * it with its `Idle` preset, and the usage panel counted it under "running now".
 *
 * A predicate rather than a `!== "not-running"` at six call sites: the question
 * has one answer and the answer has one name, which is the whole reason
 * `not-running` is derived instead of stored.
 */
export function keyIsRunning(status: DeckKeyStatus): boolean {
    return status !== "not-running"
}

/**
 * How a tooltip names a deck key's status.
 *
 * The tip printed the raw status word, so a dead key hovered as "- idle" — the
 * lie in words as well as in form.
 */
export function deckKeyStatusLabel(status: DeckKeyStatus): string {
    return status === "not-running" ? "not running" : status
}

/**
 * The ONE status a terminal tab's dot shows for the several panes inside it.
 *
 * Takes statuses ALREADY through `deckKeyStatus` — one pane, one call — so the
 * "is there a process behind this" question is still answered in exactly one
 * place. Handing this raw statuses plus exit codes would make it the fifth
 * derivation, which is the defect being closed.
 *
 * Returns `null` for a tab with no agent panes at all: that is a shell tab, and
 * its dot has its own form (`.tab-dot.shell`, --moss). `null` rather than a
 * status because "no agent here" is not a state an agent can be in.
 *
 * Precedence: a live pane outranks a dead one. A tab is only `not-running` when
 * EVERY agent pane in it is — split a dead pane beside a working one and the tab
 * still has something running in it, which is what the tab-level dot claims.
 * A dead pane cannot hold `attention`, `waiting` or `working` anyway
 * (`deckKeyStatus` overrides all three), so testing them first costs nothing
 * and reads in ladder order.
 *
 * The ladder below is `missionTail`'s RANK order — attention, waiting, working,
 * idle, then nothing-running — and `tests/deck.test.ts` asserts it stays that
 * order, because a private priority inside one surface is how two surfaces come
 * to describe the same sessions differently.
 *
 * **`waiting` used to be absent from this ladder and fell through to `idle`.**
 * That was left as a known gap for a designer to rule on. This is the ruling,
 * and it is to GRANT it. Three reasons:
 *
 *   1. The stated reason for the gap no longer exists. It was that giving the
 *      tab the hollow ring would put a *breathing* dot on the tab of every
 *      session that finished a turn — and the waiting dot does not breathe any
 *      more. It is static, and a hollow diamond carries less ink than the
 *      filled disc this tab was painting in its place, so granting it makes the
 *      strip quieter rather than busier.
 *   2. `idle` is not a weaker `waiting`, it is a different claim. The strip was
 *      painting "resting" on a session blocked on your answer — the same class
 *      of lie as the `status-idle`-on-a-dead-session bug this module exists to
 *      close, on the surface you use to move between panes.
 *   3. This dot already renders four of the five forms, `not-running`
 *      included. A vocabulary that drops exactly one of its five values on one
 *      surface is not a smaller vocabulary, it is an exception nobody can
 *      predict. Every surface that reads the derived status now shows all of it.
 */
export function tabDotStatus(paneStatuses: DeckKeyStatus[]): DeckKeyStatus | null {
    if (paneStatuses.length === 0) return null
    if (paneStatuses.includes("attention")) return "attention"
    if (paneStatuses.includes("waiting")) return "waiting"
    if (paneStatuses.includes("working")) return "working"
    if (paneStatuses.every((s) => s === "not-running")) return "not-running"
    return "idle"
}

export interface ProjectSessionCounts {
    /** Sessions in this project, agent or plain shell. */
    terms: number
    /** Agent sessions - tabs that ARE agents, whether or not one is running. */
    agents: number
    /** Agent sessions asking for you right now. See the note below. */
    attention: number
}

/**
 * The switcher card's per-project counts.
 *
 * `terms` and `agents` count what EXISTS, so a restored session belongs in both
 * - the tab is real and reachable, and neither number claims anything is
 * running.
 *
 * `attention` is a nag, and it excludes two different things for two different
 * reasons:
 *
 *   - **Dead sessions**, via the derived status. The card counted
 *     `s.status === "attention"`, which is what the agent last DID and outlives
 *     the process that did it, so a project whose agents had all exited still
 *     wore the asking marker - the card is often the only thing on screen for a
 *     project you are not looking at, so it was the last surface still saying a
 *     corpse wanted you.
 *   - **Acknowledged sessions**, via `seen`. Looking at a session is the act
 *     that stops it nagging, and the acknowledgement axis dims the NAG only:
 *     nothing here rewrites the status, and `deckKeyStatus` still reports
 *     `attention` for a seen session, so its dot is unchanged. That separation
 *     is the whole rule - a glance that rewrote the state is the original bug,
 *     and it is why `ack` no longer touches status.
 *
 * A pure function rather than a loop in the component because it is the only
 * way to test the pair: absent from the count, and still `attention` in form.
 */
export function projectSessionCounts(
    sessions: AnySession[],
    keyStatus: (s: AnySession) => DeckKeyStatus,
    seen: Readonly<Record<string, true>>
): Record<string, ProjectSessionCounts> {
    const counts: Record<string, ProjectSessionCounts> = {}
    for (const s of sessions) {
        const c = (counts[s.projectId] = counts[s.projectId] ?? {
            terms: 0,
            agents: 0,
            attention: 0
        })
        c.terms++
        if (!s.isAgent) continue
        c.agents++
        if (keyStatus(s) === "attention" && !seen[s.termId]) c.attention++
    }
    return counts
}

/**
 * Group agent sessions into per-project deck strips, in first-seen project
 * order. A project with no agent sessions produces no strip — it is "cold" and
 * reachable from the switcher, not the deck. When `active` is supplied and has
 * no strip, an empty strip is prepended so the user can start its first session.
 *
 * `compress` is the deck's MEASURED answer (`nextCompression`), applied to
 * every strip. It used to be a count - more than four keys in one project -
 * so six keys compressed to codes at 1384px with 600px of the row empty, while
 * three long names could still overflow a 900px window uncompressed.
 */
export function deriveDeckStrips(
    sessions: AnySession[],
    active?: { id: string; name: string },
    compress = false
): DeckStrip[] {
    const order: string[] = []
    const byId = new Map<string, DeckStrip>()
    for (const s of sessions) {
        let strip = byId.get(s.projectId)
        if (!strip) {
            strip = { projectId: s.projectId, projectName: s.projectName, keys: [], compressed: false }
            byId.set(s.projectId, strip)
            order.push(s.projectId)
        }
        strip.keys.push(s)
    }
    const strips = order.map((id) => {
        const strip = byId.get(id)!
        return { ...strip, compressed: compress }
    })
    if (active && !byId.has(active.id)) {
        strips.unshift({ projectId: active.id, projectName: active.name, keys: [], compressed: false })
    }
    return strips
}

/**
 * The termId to jump to when cycling agent sessions (Ctrl+Tab). Cycles across
 * all sessions in order; wraps; returns the first when `current` is unknown and
 * null when there are fewer than two sessions.
 */
export function nextSession(
    sessions: AnySession[],
    currentTermId: string | null,
    dir: 1 | -1
): string | null {
    if (sessions.length < 2) return null
    const idx = sessions.findIndex((s) => s.termId === currentTermId)
    if (idx < 0) return sessions[0].termId
    return sessions[(idx + dir + sessions.length) % sessions.length].termId
}

/**
 * Should the deck's keys compress? Measured, with memory.
 *
 * Expanded keys are tried first; if the row overflows (`scroll > client`) the
 * deck compresses and remembers how wide the expanded row needed to be. It
 * expands again only once the row is at least that wide, which is what stops
 * it flapping: compressed content is narrower, so "does it overflow now?"
 * would say no and expand straight back. A change to the keys starts over
 * (`deckFitFor`) and measures again.
 *
 * The 1px slack absorbs sub-pixel rounding between `scrollWidth` and
 * `clientWidth`.
 */
export function nextCompression(
    state: { compressed: boolean; need: number },
    m: { client: number; scroll: number }
): { compressed: boolean; need: number } {
    if (!state.compressed) return m.scroll > m.client + 1 ? { compressed: true, need: m.scroll } : state
    return m.client >= state.need ? { compressed: false, need: state.need } : state
}

/** The deck's compression decision, and the row shape it was measured for. */
export interface DeckFit {
    shape: string
    compressed: boolean
    need: number
}

/**
 * What the deck's key row holds, as a string the fit is keyed on (`deckFitFor`).
 * Everything that can change a strip's width belongs here: a project rename
 * widens its strip label without touching any key, and the active project with
 * no sessions still draws its name in an empty strip. A field left out means a
 * row that grew stays expanded and overflows until the window is resized. Pure.
 */
export function deckShape(sessions: AnySession[], active?: { id: string; name: string }): string {
    const keys = sessions.map((s) =>
        [s.termId, s.projectName, s.sessionName, s.status, s.badge, s.agentId].join("\u0000")
    )
    return keys.join("\u0001") + "|" + (active ? active.id + "\u0000" + active.name : "")
}

/**
 * The fit the deck renders with. A stored fit measured for another row shape
 * says nothing about these keys, so the row tries expanded again.
 *
 * Derived during render rather than reset by an effect. The reset used to be a
 * layout effect queuing `compressed: false` beside the measuring effect's own
 * update in the same commit; that pair is what React #185 replayed (see
 * `measureDeckFit`). Pure.
 */
export function deckFitFor(stored: DeckFit, shape: string): DeckFit {
    return stored.shape === shape ? stored : { shape, compressed: false, need: 0 }
}

/**
 * One measurement of the row as `fit` rendered it, as the next fit - or `fit`
 * itself when nothing changes, so the caller sets no state at all. Pure.
 *
 * The measurement is taken by the caller, from the DOM `fit` produced, and
 * handed in as a value. Why that matters is React #185 (ux 01-02 #1): the deck
 * used to pass `setFit(f => nextCompression(f, <read the DOM>))`, an updater
 * React may run again later. A ResizeObserver update (default priority) that
 * bailed out eagerly still sits in the hook's queue, so every sync re-render
 * replayed the queued reset and measurements from the state before it: reset
 * to expanded, then the compressed DOM read as "overflowing, compress" - a new
 * object every time, equal in value and never in identity. The measuring
 * effect had no dependency list, so each of those commits queued one more
 * measurement, and the chain hit React's nested-update limit before the
 * default-priority update could ever run.
 */
export function measureDeckFit(fit: DeckFit, m: { client: number; scroll: number }): DeckFit {
    const next = nextCompression(fit, m)
    return next === fit ? fit : { shape: fit.shape, compressed: next.compressed, need: next.need }
}

/** Longest word a tail takes: `Fix`, `Add`, `refactor`. */
const TAIL_MAX = 8

function words(name: string): string[] {
    return name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/**
 * The short identity a COMPRESSED deck key shows beside its agent badge.
 *
 * Compression hides the session name, and the badge is per-preset rather than
 * per-session — so five Claude sessions in one project compressed to five
 * identical `CLAUDE` pills. This derives a short tail from the session's OWN
 * name, so what a compressed key shows is always a truncation of what the
 * expanded key shows. Never a launch-order numeral: a position changes when a
 * sibling closes, so it would look like an identity while naming something else.
 *
 * Two shapes, because there are two kinds of name:
 *
 *   - A GENERATED name, `<preset> <n>` ("claude 2", `newTab`'s
 *     `nextTabName`), differs only in its digits, so the digits are the tail -
 *     all of them: "claude 1234" capped to "234" would be another session's.
 *     `preset` is the preset's own name; the badge is accepted in its place,
 *     since the badge is usually the preset name in capitals.
 *   - ANY OTHER name gives its first word, up to eight letters ("Fix", "Add").
 *     Trailing digits used to win here too, so a dispatched card named
 *     `task Add input validation to 1` and the generated `fakeb 1` both
 *     rendered `FAKEB 1`, and `Fix login bug` became `FL`, a code that needed
 *     a legend.
 *
 * Returns "" when there is nothing to add — a name that is only the agent's own
 * word ("claude" under a `CLAUDE` badge) carries no session identity.
 * `sessionTails` makes the tails unique across a strip.
 */
export function shortSessionLabel(sessionName: string, badge = "", preset = ""): string {
    const name = sessionName.trim()
    if (!name) return ""
    const numbered = /^(.*\S)\s+(\d+)$/.exec(name)
    if (numbered) {
        const base = numbered[1].toLowerCase()
        if ((preset && base === preset.trim().toLowerCase()) || (badge && base === badge.toLowerCase()))
            return numbered[2]
    }
    const w = words(name)
    if (w.length === 0) return ""
    const short = w[0].slice(0, TAIL_MAX).toUpperCase()
    // Nothing gained if the pill would only repeat its own badge's opening.
    return badge.toUpperCase().startsWith(short) ? "" : short
}

/**
 * Every key's tail across one strip, unique where the names allow.
 *
 * Two keys whose first words agree ("Add input validation", "Add tests") would
 * both say `ADD`; each colliding tail takes its name's second word too
 * (`ADD INPUT`, `ADD TESTS`). Two sessions that genuinely share a name (the
 * panes of one split) keep the same tail: they do share it, and the tail
 * reports the name rather than inventing a distinction.
 */
export function sessionTails(keys: { sessionName: string; badge: string; preset?: string }[]): string[] {
    const first = keys.map((k) => shortSessionLabel(k.sessionName, k.badge, k.preset))
    const count = new Map<string, number>()
    for (const t of first) if (t) count.set(t, (count.get(t) ?? 0) + 1)
    return first.map((t, i) => {
        if (!t || (count.get(t) ?? 0) < 2 || /^\d+$/.test(t)) return t
        const second = words(keys[i].sessionName.trim())[1]
        return second ? `${t} ${second.slice(0, TAIL_MAX).toUpperCase()}` : t
    })
}

/**
 * The words the deck bar's wants-you control shows for a count.
 *
 * `null` at zero, and that is the whole design: the marker only ever ADDS.
 * A bare digit disappears at zero and never teaches what it is, so it was a
 * 12px glyph in the corner that a stranger had no way to read; a word arriving
 * beside the view keys is understood the first time it appears.
 *
 * "Want you" rather than "waiting" or "needs": those two words are spent on the
 * per-session heads, where they distinguish a bell from a finished turn, and the
 * aggregate sums BOTH. Borrowing one of them would name one mechanism and lie
 * about the other. It is also the word the old flag's tooltip already used.
 *
 * A negative count returns `null` rather than rendering "-1 want you": nothing
 * can produce one (`wantsYou` counts a filtered array), and the honest answer to
 * an impossible input is to say nothing rather than to print it.
 */
export function wantsYouLabel(count: number): string | null {
    if (!Number.isFinite(count) || count <= 0) return null
    return count === 1 ? "1 wants you" : `${count} want you`
}

/**
 * What a screen reader is told about the taskbar overlay badge, or `null` when
 * there is no badge to describe.
 *
 * Built ON `wantsYouLabel` rather than beside it, and that is the requirement
 * rather than a style: the badge is a picture of a digit, so its description is
 * the only thing a screen reader gets, and a second phrasing of "who wants you"
 * is a second statement of the fact — the drift this app spent a week removing
 * from eleven surfaces. It reads what the control reads, plus the name of the
 * app, because the announcement arrives on the taskbar where nothing else says
 * which window it belongs to.
 *
 * `null` at zero, in step with `wantsYouLabel`: the badge is cleared rather
 * than drawn as a "0", so there is nothing to announce.
 */
export function wantsYouBadgeDescription(count: number): string | null {
    const label = wantsYouLabel(count)
    return label === null ? null : `DevDeck — ${label}`
}
