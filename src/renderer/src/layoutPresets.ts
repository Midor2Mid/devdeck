// Naming for saved layouts (workspace presets). Pure - unit-tested in isolation.

/** Longest layout name kept; it is a menu label. */
export const MAX_LAYOUT_NAME = 60

/**
 * The default name for a new layout: the smallest "Layout N" not already used
 * in this project. Counting the existing presets (the old rule) reissued a name
 * after a delete - with "Layout 1" and "Layout 3" saved, the next was a second
 * "Layout 3", and the menu then offered two identical Open rows.
 */
export function nextLayoutName(existing: string[]): string {
    const taken = new Set(existing)
    for (let n = 1; ; n++) if (!taken.has(`Layout ${n}`)) return `Layout ${n}`
}

/** A typed name as stored: trimmed, single-line, capped; blank = use `fallback`. */
export function cleanLayoutName(raw: string | null | undefined, fallback: string): string {
    // eslint-disable-next-line no-control-regex
    const clean = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_LAYOUT_NAME).trim()
    return clean || fallback
}

/**
 * `name`, or `name 2`, `name 3`... - the first not already used in this project.
 * A typed name is deduped like the default one: two layouts with one name are
 * two identical Open rows in the project menu.
 */
export function uniqueLayoutName(name: string, existing: string[]): string {
    const taken = new Set(existing)
    if (!taken.has(name)) return name
    for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`
}

/**
 * The confirm for Open layout's replace, by count. It names how many RUNNING
 * agent sessions close (the expensive part), and it does not promise more
 * reopening than the Reopen ring holds (`ringCap`, CLOSED_RING_CAP).
 */
export function replaceLayoutMessage(a: {
    projectName: string
    presetName: string
    panes: number
    runningAgents: number
    ringCap: number
}): string {
    const s = (n: number): string => (n === 1 ? "" : "s")
    const what =
        `This closes ${a.panes} pane${s(a.panes)}` +
        (a.runningAgents
            ? `, including ${a.runningAgents} running agent session${s(a.runningAgents)}.`
            : ", none of them a running agent.")
    const back =
        a.panes <= a.ringCap
            ? " You can reopen them one at a time from Ctrl+K (Reopen the last closed session)."
            : ` Only the last ${a.ringCap} can be reopened from Ctrl+K.`
    return `Replace what is open in ${a.projectName} with "${a.presetName}"? ${what}${back}`
}
