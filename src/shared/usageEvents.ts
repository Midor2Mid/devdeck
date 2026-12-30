/**
 * The usage-event allow-list: every name the local usage log will ever accept.
 *
 * **Why it is a closed list built from closed id sets.** A usage event is a
 * string a client chose, and it ends up as a line in a file that is later read
 * by an agent. A free-form name would let a renderer bug (or a paired device)
 * write a path, a prompt, a project name or a secret into that file. So a name
 * is only valid if it is exactly `<family>:<id>` with the id taken from a
 * literal array below. Nothing the user typed can be an id.
 *
 * **The arrays are hand-written, not derived.** `src/shared` cannot import
 * renderer types. Drift is meant to be caught the other way: a renderer-side test
 * (tests/track.test.ts) asserts the store's views and `*Open` modals are all
 * covered by these arrays.
 *
 * **Palette ids are only the stable ones.** The palette also builds ids from
 * runtime data (`new:<agentId>`, `resume:<agentId>`, `ssh:<profileId>`,
 * `theme:<id>`, `style:<id>`, `pipeline:<id>`, `go:<termId>`, `proj:<id>`).
 * Those are open sets -- user-defined agents, profiles, pipelines -- so they
 * are deliberately NOT here and their runs are not logged. Logging them would
 * mean accepting ids the user chose, which is the leak this list prevents.
 */

/** Mirrors `MainView` in the renderer store. */
export const VIEW_IDS = ["mission", "tasks", "terminal", "editor", "browser"] as const

/**
 * One per `*Open` modal flag in the renderer store: the id is the flag name
 * minus the `Open` suffix, case kept (`usageOpen` -> "usage", a future
 * `remoteSettingsOpen` -> "remoteSettings"). tests/track.test.ts derives it
 * the same way, so a new flag missing here fails that test.
 * "ideas" is listed up front for the Ideas report modal a later task adds.
 */
export const MODAL_IDS = [
    "ideas",
    "activity",
    "usage",
    "worktrees",
    "composer",
    "palette",
    "extend",
    "search",
    "review",
    "shortcuts"
] as const

/** The stable palette command ids (see the note above on the dynamic ones). */
export const PALETTE_IDS = [
    "new:shell",
    "layout:tabs",
    "layout:grid",
    "layout:overview",
    "act:recent",
    "act:search",
    "act:pending",
    "act:review-panel",
    "act:zoom",
    "act:split-right",
    "act:split-down",
    "act:reopen",
    "act:composer",
    "act:usage",
    "act:pipelines",
    "act:settings",
    "act:addproject",
    "act:extend",
    "act:worktrees",
    "act:review-project",
    "act:activity",
    "act:shortcuts",
    "act:glossary",
    "act:about"
] as const

/**
 * What kind of terminal pane was opened. An ssh profile is a plain shell pane
 * that runs an ssh command, so the store cannot tell it from a shell and there
 * is deliberately no "ssh" kind (it would never be emitted).
 */
export const PANE_KINDS = ["shell", "agent"] as const

/** Operations whose slow runs are worth knowing about. `n` carries milliseconds. */
export const OP_IDS = ["startup", "project.switch", "search"] as const

/** Events with no id parameter. */
const PLAIN_EVENTS = ["board.dispatch", "remote.connect", "ideas.generate"] as const

/** The exact set of names the log accepts. */
export const USAGE_EVENTS: readonly string[] = [
    ...VIEW_IDS.map((id) => `view.open:${id}`),
    ...MODAL_IDS.map((id) => `modal.open:${id}`),
    ...PALETTE_IDS.map((id) => `palette.run:${id}`),
    ...PANE_KINDS.map((k) => `pane.open:${k}`),
    ...PLAIN_EVENTS,
    ...OP_IDS.map((id) => `op.slow:${id}`)
]

/** A name that passed `isUsageEvent`. */
export type UsageEventName = string & { readonly __usageEvent: never }

const ALLOWED: ReadonlySet<string> = new Set(USAGE_EVENTS)

/** Is this exactly one of the allowed names? Exact match only, no pattern. */
export function isUsageEvent(name: unknown): name is UsageEventName {
    return typeof name === "string" && ALLOWED.has(name)
}

/** One line of `usage-events.jsonl`. `t` is epoch ms; `n` is an optional magnitude. */
export type UsageLine = { e: UsageEventName; t: number; n?: number }

/** Per-day counts, keyed `YYYY-MM-DD` (UTC). */
export type DailyRollup = Record<string, Record<UsageEventName, number>>
