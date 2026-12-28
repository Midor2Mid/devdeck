import type { AgentPreset } from "./settings"
import { commandFitsProject, type ProjectScan } from "./runProject"

/** One "New" row the palette offers for a configured startup command. */
export interface PaletteLaunch {
    preset: AgentPreset
    title: string
    /** An agent starts a session; a command opens a shell that runs it. */
    kind: "agent" | "command"
}

/**
 * The palette's launch rows, under the terminal launcher's own rules.
 *
 * It listed every preset as "New <name> session", so a project whose launcher
 * said "Not shown here: Build - this project's package.json has no such
 * script" was offered "New Build session" one keystroke away. A command is not
 * a session either: it is run, in a plain shell. So the same script filter
 * applies (commandFitsProject, which also hides scripts while the scan runs),
 * and a command reads "Run <name>".
 */
export function paletteLaunches(agents: readonly AgentPreset[], scan: ProjectScan | null | undefined): PaletteLaunch[] {
    const out: PaletteLaunch[] = []
    for (const a of agents) {
        if (a.runMode === "normal") {
            if (commandFitsProject(a.command, scan)) out.push({ preset: a, title: `Run ${a.name}`, kind: "command" })
        } else out.push({ preset: a, title: `New ${a.name} session`, kind: "agent" })
    }
    return out
}
