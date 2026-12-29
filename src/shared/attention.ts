/**
 * CLI-declared attention signals: the wire shape, and the only place that
 * decides what an agent CLI's hook event MEANS.
 *
 * Why this exists at all. Everything DevDeck says about "which agent needs me"
 * is currently INFERRED from pty bytes — output means working, `agentIdleMs` of
 * silence means the turn ended, a BEL means a question. That inference has now
 * produced four separate defects (a glance clearing a live question, a remount's
 * replay manufacturing a hand-back, an OSC sequence cut mid-chunk manufacturing
 * a bell, a replayed transcript aging the silence clock), and every one of them
 * was a false claim on the single question this product exists to answer. An
 * agent CLI can *state* "I am blocked on a question" exactly, over a hook. A
 * statement is not the same evidence as a guess, and this module is where the
 * statement enters DevDeck.
 *
 * Shared, so both halves agree on one wire shape: `main` validates what arrives
 * on the socket, the preload types the channel, and the renderer reads the
 * record. No electron, no node builtins, no DOM — `tests/architectureBoundaries.test.ts`
 * R4 enforces that, which is why the path checks below are regexes rather than
 * `path.isAbsolute`.
 *
 * NOTHING HERE REACHES THE NETWORK, AND THAT IS STRUCTURAL. This module and
 * `main/attention.ts` are scanned by `tests/attentionHook.test.ts` for every
 * outbound-capable API in the language; the hook is an inbound route on a
 * loopback listener and there is no code path from a hook to a socket DevDeck
 * did not already accept a connection on. `product-director` §5 forbids
 * telemetry outright — even anonymous, even for the beta — so the guarantee is
 * a scan the suite fails on, not a sentence in a comment.
 */

import { DEVDECK_TOKEN_ENV } from "./mcpEnv"

/** Env var carrying the DevDeck session id into an agent's own environment. */
export const DEVDECK_SESSION_ENV = "DEVDECK_SESSION"

/**
 * Env var carrying the full hook URL, for CLIs whose hooks are `command`-type
 * only (Codex) and therefore have to `curl` it themselves. Claude Code's `http`
 * hooks do not use it: env interpolation there is documented for HEADER values
 * and not for the url, so `hookSettingsFragment` writes a literal url.
 */
export const DEVDECK_HOOK_URL_ENV = "DEVDECK_HOOK_URL"

/**
 * Env var carrying THIS pane's own hook credential: an HMAC of its session id
 * under a secret main mints per listener run (`main/mcpserver.ts`).
 *
 * Why not the shared MCP token. Every agent pane — and every child of one: the
 * agent's Bash tool, `npm test`, a postinstall script — holds
 * `DEVDECK_MCP_TOKEN`, and with only that a single `curl` naming another pane
 * in `X-DevDeck-Session` was accepted as an exact match for that pane (round 4
 * security review S1). Now that a declared Stop moves a Board card and ends a
 * pipeline step, that is a cross-pane forgery. A per-pane credential makes the
 * BEARER decide which session a hook is about; the header can only agree with
 * it. The secret rotates on every listener start and is dropped on stop, so a
 * credential a running pane keeps posting to a port DevDeck no longer owns is
 * dead (S3).
 */
export const DEVDECK_HOOK_TOKEN_ENV = "DEVDECK_HOOK_TOKEN"

/** The one route. Sits on the MCP server's existing 127.0.0.1 listener. */
export const HOOK_PATH = "/hook"

/**
 * Header carrying the DevDeck session id, lower-cased as node delivers it.
 *
 * This is the correlation channel, and it is exact: DevDeck puts
 * `DEVDECK_SESSION` into the pty's environment, the hook config interpolates
 * that var into this header, and the CLI sends it back. It is ADDRESSING, not
 * authentication — see `main/attention.ts` for why that distinction is stated
 * rather than blurred.
 */
export const SESSION_HEADER = "x-devdeck-session"

/**
 * What a `Stop` says is still running after the turn ended, as task ids.
 *
 * Claude Code ends its turn when it hands work to the background, and wakes
 * itself when that work reports back. So a `Stop` is only the end if nothing
 * that will wake it is left. Three groups, because they answer that differently:
 *  - `helpers` (sub-agents, workflows) always end and always report back;
 *  - `commands` (background shells) might be a test run or a dev server, and
 *    nothing here can tell which;
 *  - `others` (monitors, teammates, MCP tasks, types this build has never heard
 *    of) are likewise counted and not interpreted.
 */
export interface BackgroundWork {
    helpers: string[]
    commands: string[]
    others: string[]
}

/** What an agent can say about itself. A strict subset of `AgentStatus`. */
export type DeclaredState = "attention" | "waiting" | "working"

/**
 * How the addressing was resolved. `none` means it was not.
 *
 * `session-token` is the only one PROVEN: the hook carried the per-pane
 * credential for exactly that session. It is the only one allowed to move a
 * Board card, finish a pipeline step or mark a pane hooked. The others came in
 * on the shared MCP token (the manual setup in docs/attention-hooks.md), where
 * any agent pane can name any other; they still paint a status, as before this
 * branch, and do nothing more.
 */
export type MatchedBy = "session-token" | "session-env" | "cli-session" | "cwd" | "none"

/**
 * One declaration, as it reaches the renderer.
 *
 * `termId` is `null` for a hook DevDeck could not attribute. That case is
 * carried rather than dropped on purpose: a hook that never lands is a SILENT
 * false negative, which the competitive review names as the worst failure class
 * for this product — the user believes they are being told and they are not.
 */
export interface DeclaredSignal {
    /** The DevDeck session this was matched to, or null when it could not be. */
    termId: string | null
    state: DeclaredState
    matchedBy: MatchedBy
    /** ms epoch, stamped by main when the hook arrived — never by the client. */
    at: number
    /** The CLI's own event name, verbatim, for the tooltip. */
    event: string
    /** The agent's own words, if the hook carried any. Capped and cleaned. */
    message?: string
    /** The CLI's own session id, when it sent one. */
    sessionId?: string
    /**
     * Absolute local path to the CLI's own transcript, when it sent one.
     *
     * This is what retires the roadmap's `claude --session-id <uuid>` plan: the
     * hook hands DevDeck the exact transcript for this exact pane, so nothing
     * has to inject a flag into the user's launch command and `usage.ts` stops
     * guessing which `.jsonl` under `~/.claude/projects` belongs to which pane.
     *
     * STORED AS AN OPAQUE STRING AND NEVER OPENED. It arrives from an HTTP
     * client, and a guard that reads a string and then hands it to
     * `readFileSync` is the recurring defect in this codebase. Whoever adds the
     * reader re-validates it there, against the real filesystem, with the
     * capability the API already has — not against this regex.
     */
    transcriptPath?: string
    /** The cwd the CLI reported, cleaned. Used for the fallback match. */
    cwd?: string
    /**
     * `Stop` only: what is still running. Absent when the CLI did not say
     * (before 2.1.145), which is not the same as three empty lists.
     */
    background?: BackgroundWork
}

/**
 * Claude Code `hook_event_name` -> what it declares.
 *
 * Only the four events that carry a hand-over fact. `PreToolUse`/`PostToolUse`
 * would also be exact evidence of "working", and they are deliberately absent:
 * they fire per tool call, so a single turn would post dozens of times, and
 * `Stop` + `Notification` + `UserPromptSubmit` already cover every transition
 * DevDeck paints. A hook that fires on every tool call is also a hook whose
 * failure blocks a tool call, which is a cost the signal does not justify.
 *
 * `SessionStart` declares nothing and is still listed: it is accepted so the
 * first event of a session can BIND the CLI's session id to a DevDeck session
 * (see `main/attention.ts`), which is what carries correlation through the rest
 * of the run.
 */
export const HOOK_EVENT_STATES: Record<string, DeclaredState | null> = {
    Notification: "attention",
    Stop: "waiting",
    UserPromptSubmit: "working",
    SessionStart: null
}

/**
 * Claude Code `notification_type` -> what it declares, where it differs from
 * the event's default.
 *
 * `Notification` fires for a dozen reasons and only some of them are "your
 * move". `agent_completed` is a hand-back, not a question. The auth,
 * elicitation-result and quota-resume notifications are not about the user at
 * all, and mapping them to `attention` would put DevDeck straight back into
 * claiming a session wants you when it does not — the exact failure the
 * inference was replaced for.
 */
export const NOTIFICATION_STATES: Record<string, DeclaredState | null> = {
    permission_prompt: "attention",
    // A reminder of a `Stop`, not a question: "finished about 60 seconds ago and
    // you haven't typed since". As `attention` it raised a second, louder notice
    // for every turn the user was away for.
    idle_prompt: "waiting",
    agent_needs_input: "attention",
    elicitation_dialog: "attention",
    elicitation_url_dialog: "attention",
    // A SUBAGENT'S permission prompt: "<worker> needs permission for <tool>",
    // or "<worker> needs network access to <host>". Same question, asked on
    // behalf of a worker, and answering it is still the user's move. It reached
    // the user before this line existed only by falling through to the event
    // default, which is luck rather than a decision — see the block below.
    worker_permission_prompt: "attention",
    agent_completed: "waiting",
    auth_success: null,
    elicitation_complete: null,
    elicitation_response: null,
    quota_auto_resume_fired: null,
    quota_auto_resume_stale: null,
    quota_auto_resume_disabled: null,
    // THE THREE THAT WERE PAINTING A PHANTOM ATTENTION. Every member of the
    // CLI's union that is absent from this map falls through to
    // `HOOK_EVENT_STATES.Notification` — which is `attention`. That fallback is
    // deliberate and stays (a vendor adding a new "needs input" type must reach
    // the user), but it means an ANNOUNCEMENT was being painted as a question,
    // on the one axis this product asks to be trusted on. None of these three
    // is the user's move:
    //
    //  - `push_notification` is the delivery transport, not a state. The CLI
    //    emits it around sending a push elsewhere (it is skipped outright with
    //    `disabledReason:"user_present"`), carrying whatever message prompted
    //    the push. The semantically-typed notification covers the real case.
    //  - `computer_use_enter` announces the agent taking the screen. It is
    //    declared in the union and has no emission site in this build, so there
    //    is no message to read; either way it says the agent is acting, never
    //    that it is asking.
    //  - `computer_use_exit` is "Claude is done using your computer", emitted
    //    in the computer-use turn cleanup. Tempting to call a hand-back, and
    //    wrong: it ends a PHASE, not the turn, and a declared `waiting` HOLDS
    //    against the screen classifier until the user acts — so guessing here
    //    would freeze a still-working tile at "waiting". `Stop` already carries
    //    the real hand-back, exactly, and is already wired.
    //
    // Read off the shipped binary's own enumeration (claude.exe 1.2.3, the
    // `Efr=[...]` literal) rather than from the docs, which do not list them.
    // That enumeration is the reason this can be called complete rather than
    // merely longer: it is the whole union, not the members someone recalled.
    push_notification: null,
    computer_use_enter: null,
    computer_use_exit: null
}

/**
 * `SessionStart.source` — why this session is starting.
 *
 * The CLI's own union. `clear` and `compact` are the two that mean the
 * conversation's context was just thrown away and rebuilt, which is the fact
 * DevDeck was receiving and discarding: `/clear` is what a user runs by hand to
 * hold token cost down, and `compact` is the automatic version of the same
 * pressure. `startup`, `resume` and `fork` are ordinary starts.
 *
 * An unrecognised value is dropped rather than carried. `source` is an inbound
 * field like any other, and a string an attacker picked must not reach anything
 * downstream that branches on it.
 */
export const SESSION_START_SOURCES = ["startup", "resume", "clear", "compact", "fork"] as const
export type SessionStartSource = (typeof SESSION_START_SOURCES)[number]

/** The sources that mean the context was just discarded. */
export const CONTEXT_RESET_SOURCES: readonly SessionStartSource[] = ["clear", "compact"]

/** One sub-agent lifecycle event, validated. */
export interface SubagentEvent {
    phase: "start" | "stop"
    /** The CLI's own id for the sub-agent, when it sent a usable one. */
    id?: string
    /** The sub-agent's type name ("Explore", "general-purpose"), cleaned. */
    type?: string
}

/** Claude Code's sub-agent events -> the phase they report. */
export const SUBAGENT_EVENTS: Record<string, SubagentEvent["phase"]> = {
    SubagentStart: "start",
    SubagentStop: "stop"
}

/**
 * A fact about a session's run that is not a state, as it reaches the renderer.
 *
 * Kept off `DeclaredSignal` on purpose: that record is the provenance of
 * `agentStatus`, and none of these is a status. `session-start` proves the pane
 * is hooked before its first turn ends (the Board stops trusting the quiet timer
 * for it); the sub-agent pair lets a card say "2 sub-agents running" as a count
 * of things the CLI said, not a guess. Only ever emitted for an ATTRIBUTED hook:
 * a fact about no session in particular has nowhere to be shown.
 */
export interface HookFact {
    termId: string
    kind: "session-start" | "subagent-start" | "subagent-stop"
    matchedBy: Exclude<MatchedBy, "none">
    /** ms epoch, stamped by main. */
    at: number
    subagentId?: string
    subagentType?: string
}

function cleanSource(v: unknown): SessionStartSource | undefined {
    return typeof v === "string" && (SESSION_START_SOURCES as readonly string[]).includes(v)
        ? (v as SessionStartSource)
        : undefined
}

/** Caps. A hook payload is metadata; anything larger is a mistake or abuse. */
export const MAX_MESSAGE = 400
export const MAX_PATH = 1024
export const MAX_ID = 200
/** Body cap for the hook route, well under the MCP route's 1 MB. */
export const MAX_HOOK_BODY_BYTES = 64 * 1024

const isDeclaredState = (v: unknown): v is DeclaredState =>
    v === "attention" || v === "waiting" || v === "working"

/**
 * Strip control characters and collapse whitespace, then cap.
 *
 * Every string here is shown to the user, and one of them is the agent's own
 * last message — which is arbitrary model output containing newlines, ANSI and
 * anything else. A raw value would let a hook draw with escape sequences on a
 * surface that is not a terminal.
 */
function clean(v: unknown, cap: number): string | undefined {
    if (typeof v !== "string") return undefined
    // eslint-disable-next-line no-control-regex
    const flat = v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim()
    if (!flat) return undefined
    return flat.length > cap ? flat.slice(0, cap - 1) + "…" : flat
}

/** An id we are willing to echo back and key a Map on. */
function cleanId(v: unknown): string | undefined {
    if (typeof v !== "string") return undefined
    const t = v.trim()
    if (!t || t.length > MAX_ID) return undefined
    return /^[A-Za-z0-9._:-]+$/.test(t) ? t : undefined
}

/**
 * An absolute path, as a string, with no attempt to touch the filesystem.
 *
 * Windows drive-letter, UNC and POSIX forms, because a hook can arrive from a
 * CLI running under Git Bash or WSL on the same machine. A NUL byte is refused
 * outright: it is the classic way to make one string look like two to different
 * layers, and no legitimate path carries one.
 */
function cleanPath(v: unknown): string | undefined {
    if (typeof v !== "string") return undefined
    const t = v.trim()
    if (!t || t.length > MAX_PATH || t.includes("\u0000")) return undefined
    return /^([A-Za-z]:[\\/]|\\\\|\/)/.test(t) ? t : undefined
}

/** Background task types that always end and always wake the agent when they do. */
const HELPER_TYPES: readonly string[] = ["subagent", "workflow"]
/** A listed task in one of these is over; the list is meant to hold only live ones. */
const OVER_STATUSES: readonly string[] = ["completed", "failed", "killed", "stopped", "cancelled"]
/** More background tasks than this is a mistake or abuse, not a real fan-out. */
export const MAX_BACKGROUND_TASKS = 64

/** `background_tasks` as ids by group, or undefined when the CLI did not send a list. */
function cleanBackground(v: unknown): BackgroundWork | undefined {
    if (!Array.isArray(v)) return undefined
    const out: BackgroundWork = { helpers: [], commands: [], others: [] }
    v.slice(0, MAX_BACKGROUND_TASKS).forEach((raw: unknown, i) => {
        if (!raw || typeof raw !== "object") return
        const t = raw as Record<string, unknown>
        if (typeof t.status === "string" && OVER_STATUSES.includes(t.status)) return
        // An unusable id still counts: the number shown is what must be right.
        const id = cleanId(t.id) ?? `#${i}`
        if (typeof t.type === "string" && HELPER_TYPES.includes(t.type)) out.helpers.push(id)
        else if (t.type === "shell") out.commands.push(id)
        else out.others.push(id)
    })
    return out
}

/** A validated hook, minus the correlation main has yet to do. */
export interface ParsedHook {
    state: DeclaredState
    event: string
    background?: BackgroundWork
    message?: string
    sessionId?: string
    transcriptPath?: string
    cwd?: string
    /** The session id the CLI was told to send back, from the body. */
    declaredSession?: string
}

export type ParseResult =
    /** Understood, and it says something about the session's state. */
    | { kind: "signal"; hook: ParsedHook }
    /**
     * Understood, and it declares nothing to paint — `SessionStart`, an
     * `auth_success` notification, an event this build does not map. Accepted
     * (a hook must never look broken to the CLI that sent it) and silent: an
     * activity row per ignored event would be noise, and a chatty vendor could
     * fill the feed with it.
     */
    | {
          kind: "ignored"
          event: string
          sessionId?: string
          cwd?: string
          /**
           * `SessionStart.source`, when the CLI sent a recognised one. Carried
           * on the IGNORED branch on purpose: a context reset declares no state
           * — `DeclaredState` has three members and none of them is true of a
           * cleared session — so it must not become a signal. It is a fact
           * about the run, and the run's facts live here.
           */
          source?: SessionStartSource
          /**
           * `SubagentStart` / `SubagentStop`, when the CLI sent one. Also on the
           * IGNORED branch, and for the same reason as `source`: a sub-agent
           * starting or finishing says nothing about whether the MAIN agent is
           * working or waiting on you. A background sub-agent can finish after
           * the main turn has stopped, so mapping its stop to any
           * `DeclaredState` would repaint a finished session as working. It is
           * a fact about the run, carried to the renderer as a `HookFact`.
           */
          subagent?: SubagentEvent
      }
    /** Not a hook payload at all. */
    | { kind: "invalid"; reason: string }

/**
 * Validate one hook body. Every field is checked; nothing is trusted.
 *
 * Two accepted shapes, and the second is the reason this is not hard-coded to
 * one vendor:
 *  - a CLI's native hook payload, discriminated by `hook_event_name`;
 *  - DevDeck's own explicit `{ state, event }`, for a CLI whose hooks are
 *    `command`-type only and has to be wrapped by hand (Codex), or a vendor
 *    whose event names this build has never heard of.
 *
 * The explicit form is checked FIRST so a wrapper can override a mapping this
 * build gets wrong, without waiting for a DevDeck release.
 */
export function parseHook(raw: unknown): ParseResult {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { kind: "invalid", reason: "body is not a JSON object" }
    }
    const b = raw as Record<string, unknown>
    const event =
        clean(b.hook_event_name, 64) ?? clean(b.event, 64) ?? (b.state ? "declared" : undefined)
    if (!event) return { kind: "invalid", reason: "no hook_event_name and no state" }

    const sessionId = cleanId(b.session_id)
    const cwd = clean(b.cwd, MAX_PATH)
    // Only `SessionStart` carries a source. Reading it off any event would let
    // a payload attach "clear" to something that never resets anything.
    const source = event === "SessionStart" ? cleanSource(b.source) : undefined
    const common = { event, sessionId, cwd }
    // Before the state mapping, and only when no explicit `state` overrides it:
    // a sub-agent event declares no state (see `subagent` on `ParseResult`).
    const phase = b.state === undefined && event in SUBAGENT_EVENTS ? SUBAGENT_EVENTS[event] : undefined
    if (phase) {
        const subagent: SubagentEvent = { phase }
        const id = cleanId(b.agent_id)
        const type = clean(b.agent_type, 64)
        if (id) subagent.id = id
        if (type) subagent.type = type
        return { kind: "ignored", ...common, subagent }
    }

    let state: DeclaredState | null | undefined
    if (b.state !== undefined) {
        if (!isDeclaredState(b.state)) {
            return { kind: "invalid", reason: "state must be attention, waiting or working" }
        }
        state = b.state
    } else if (event === "Notification") {
        // The event alone is not enough here: a `Notification` can be a
        // permission prompt (your move) or an auth success (not about you).
        // An unmapped notification_type falls back to the event's default
        // rather than being dropped — a vendor adding a new "needs input"
        // notification should reach the user, and the cost of the wrong
        // direction is a false attention claim.
        const nt = clean(b.notification_type, 64)
        state = nt !== undefined && nt in NOTIFICATION_STATES
            ? NOTIFICATION_STATES[nt]
            : HOOK_EVENT_STATES.Notification
    } else {
        state = event in HOOK_EVENT_STATES ? HOOK_EVENT_STATES[event] : undefined
    }

    if (state === undefined || state === null) return { kind: "ignored", ...common, source }

    return {
        kind: "signal",
        hook: {
            state,
            ...common,
            // In vendor order of specificity. `notification_text` is the
            // sentence Claude Code shows the user itself, so it is the closest
            // thing to the question being asked; `last_assistant_message` is
            // the whole final message and is capped hard.
            message:
                clean(b.notification_text, MAX_MESSAGE) ??
                clean(b.message, MAX_MESSAGE) ??
                clean(b.last_assistant_message, MAX_MESSAGE) ??
                clean(b.user_input, MAX_MESSAGE),
            transcriptPath: cleanPath(b.transcript_path),
            // The state stays `waiting` here even with helpers running: what
            // that means for a pane is decided once, in the renderer
            // (hookProgress.ts), where a hook's proof of its pane is known.
            background: event === "Stop" ? cleanBackground(b.background_tasks) : undefined,
            declaredSession: cleanId(b.devdeck_session)
        }
    }
}

/**
 * The exact `hooks` block to merge into a project's
 * `.claude/settings.local.json`.
 *
 * A function rather than a doc snippet so `docs/hooks.md` and any future writer
 * read one source, and so the documented example is pinned by a test instead of
 * drifting the first time the route or a header name changes.
 *
 * Four decisions worth the words:
 *
 *  - **The url is a literal**, not `${DEVDECK_HOOK_URL}`. Claude Code documents
 *    `$VAR` interpolation for HTTP hook HEADER values; it does not document it
 *    for the url, and a url that silently interpolated to nothing would be a
 *    hook that never fires, which is this feature's worst failure.
 *  - **`allowedEnvVars` is mandatory, not optional.** An env var not listed
 *    there is replaced with an EMPTY STRING rather than left alone, so omitting
 *    it would send a blank token and a blank session id — an unauthorised hook
 *    that also could not be correlated.
 *  - **A short `timeout`.** DevDeck answers on loopback in microseconds. The
 *    default is 600 seconds, and the one thing a supervision feature must never
 *    do is hold up the agent it is supervising.
 *  - **`X-DevDeck-Session` is what makes correlation exact.** Without it a hook
 *    can only be matched by cwd, and DevDeck's whole premise is several agents
 *    in one repo.
 */
export function hookSettingsFragment(port: number): {
    hooks: Record<string, { matcher?: string; hooks: Record<string, unknown>[] }[]>
} {
    const one = {
        type: "http",
        url: `http://127.0.0.1:${port}${HOOK_PATH}`,
        headers: {
            Authorization: `Bearer \${${DEVDECK_TOKEN_ENV}}`,
            "X-DevDeck-Session": `\${${DEVDECK_SESSION_ENV}}`
        },
        allowedEnvVars: [DEVDECK_TOKEN_ENV, DEVDECK_SESSION_ENV],
        timeout: 5
    }
    // An empty matcher on Notification fires for every notification_type, and
    // `parseHook` is what decides which of them mean anything. Filtering here
    // instead would put the mapping in the user's settings file, where a DevDeck
    // release could not correct it.
    return {
        hooks: {
            Notification: [{ hooks: [one] }],
            Stop: [{ hooks: [one] }],
            UserPromptSubmit: [{ hooks: [one] }],
            SessionStart: [{ hooks: [one] }]
        }
    }
}

/**
 * The whole content of the hooks file DevDeck hands its own Claude panes with
 * `--settings` (`main/claudeHooks.ts` writes it, `shared/hookLaunch.ts` adds the
 * flag).
 *
 * The manual fragment's events plus the two sub-agent events, sending the
 * per-pane credential rather than the shared token. Separate from
 * `hookSettingsFragment` because that one is pinned to the pasted example in
 * `docs/attention-hooks.md`, and the manual setup has no use for a sub-agent
 * count. Same hook entry, so the same four decisions hold: a literal url, both
 * env vars in `allowedEnvVars`, a short timeout, the session header. NO SECRET:
 * the token and the session id are `${VAR}` references resolved from the pane's
 * own environment at post time, so the file is safe to leave on disk.
 */
export function devdeckHooksFile(port: number): ReturnType<typeof hookSettingsFragment> {
    // The manual entry, re-keyed to the PER-PANE credential: what this file's
    // hooks send proves which pane they came from (see DEVDECK_HOOK_TOKEN_ENV).
    const one = {
        ...(hookSettingsFragment(port).hooks.Stop[0].hooks[0] as Record<string, unknown>),
        headers: {
            Authorization: `Bearer \${${DEVDECK_HOOK_TOKEN_ENV}}`,
            "X-DevDeck-Session": `\${${DEVDECK_SESSION_ENV}}`
        },
        allowedEnvVars: [DEVDECK_HOOK_TOKEN_ENV, DEVDECK_SESSION_ENV]
    }
    const events = ["Notification", "Stop", "UserPromptSubmit", "SessionStart", "SubagentStart", "SubagentStop"]
    return { hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [{ ...one }] }]])) }
}
