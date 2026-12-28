/**
 * What to call one terminal pane where several are shown side by side (the
 * Grid layout's card headers).
 *
 * Panes have no name of their own - the TAB does - so every pane of a split tab
 * used to read the tab's name, and two plain shells read "shell 1" twice. The
 * name is built from what DevDeck actually knows about the pane, most specific
 * first: the agent it runs, the command it was started with, the folder it was
 * started in when that is not the project root (a worktree), the shell kind.
 * Nothing here is guessed from output, so a name never claims more than the
 * launch did.
 *
 * Stable fallback: a pane that is alone in its tab is called by the tab's name
 * (which the user may have renamed - that wins), and a pane DevDeck knows
 * nothing distinguishing about is "<tab> · pane N", N being its place in the
 * tab, which does not change while the layout does not.
 */
export interface PaneFacts {
    tabName: string
    /** 0-based position of this pane among its tab's panes. */
    index: number
    /** How many panes the tab holds. */
    count: number
    /** The preset name for an agent pane; undefined for a shell. */
    agentName?: string
    /** The command the pane was started with, if any. */
    command?: string
    /** The folder the pane was started in, if it differs from the default. */
    cwd?: string
    projectPath: string
    /** The shell's label ("Git Bash") when one was picked explicitly. */
    shellLabel?: string
}

const MAX_COMMAND = 28

/** Last path segment, for either separator; "" for a root or an empty path. */
export function baseName(p: string): string {
    const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/)
    return parts[parts.length - 1] ?? ""
}

function samePath(a: string, b: string): boolean {
    const norm = (p: string): string => p.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase()
    return norm(a) === norm(b)
}

function shortCommand(c: string): string {
    const one = c.trim().replace(/\s+/g, " ")
    return one.length > MAX_COMMAND ? one.slice(0, MAX_COMMAND - 1) + "\u2026" : one
}

/** The most specific thing known about this pane, or undefined. */
export function paneDetail(f: PaneFacts): string | undefined {
    if (f.agentName) return f.agentName
    if (f.command?.trim()) return shortCommand(f.command)
    if (f.cwd && !samePath(f.cwd, f.projectPath)) {
        const b = baseName(f.cwd)
        if (b) return b
    }
    return f.shellLabel || undefined
}

export function paneName(f: PaneFacts): string {
    if (f.count <= 1) return f.tabName
    const detail = paneDetail(f)
    // The position stays even with a detail: two panes can share one (two
    // Git Bash shells), and the number is what tells them apart.
    return `${f.tabName} · ${detail ?? "pane"} ${f.index + 1}`
}

/** The per-terminal maps a session's name is built from (a slice of the store). */
export interface PaneLabelState {
    termNames: Readonly<Record<string, string>>
    termAgents: Readonly<Record<string, string>>
    termInit: Readonly<Record<string, string>>
    termCwd: Readonly<Record<string, string>>
    termShells: Readonly<Record<string, string>>
}

/**
 * THE name of one session, for every surface that names it: the pane header,
 * the deck key, the palette, the Live board, notifications and "Closed …".
 *
 * Two functions used to answer this. Pane headers said `shell 3 · pane 2`
 * (paneName) while the store stamped the same pane `shell 3 (2)` at split time
 * and everything else read that - one pane, two names, depending on where you
 * looked. Now a name the user (or a restore) set wins, and everything else is
 * paneName over the same facts.
 */
/** A pre-0.26 auto-name a split gave its new pane: the tab's name plus " (k)". */
export function isLegacySplitName(name: string, tabName: string): boolean {
    return name.startsWith(tabName + " (") && /^ \(\d+\)$/.test(name.slice(tabName.length))
}

export function sessionLabel(
    termId: string,
    tab: { name: string; leaves: readonly string[] },
    projectPath: string,
    st: PaneLabelState,
    names: { agent: (id: string) => string | undefined; shell: (kind: string) => string | undefined },
    shellId = "shell"
): string {
    const explicit = st.termNames[termId]
    // "shell 3 (2)" is the name a split used to write for its new pane, saved
    // in workspaces from before 0.26; it is not a name anyone chose.
    if (explicit?.trim() && !isLegacySplitName(explicit, tab.name)) return explicit
    const agentId = st.termAgents[termId] ?? shellId
    const isShell = agentId === shellId
    const kind = st.termShells[termId]
    return paneName({
        tabName: tab.name,
        index: Math.max(0, tab.leaves.indexOf(termId)),
        count: tab.leaves.length,
        agentName: isShell ? undefined : (names.agent(agentId) ?? agentId),
        // An agent's init line is its own command; the agent name says more.
        command: isShell ? st.termInit[termId] : undefined,
        cwd: st.termCwd[termId],
        projectPath,
        shellLabel: kind ? names.shell(kind) : undefined
    })
}

/**
 * The base of a NEW tab's name (the store appends the tab count). An explicit
 * label wins, then the agent; a plain shell is named by the command it was
 * opened to run, or by the folder it opened in when that is not the project
 * root (a worktree). Only a shell DevDeck knows nothing more about is "shell".
 */
export function tabBaseLabel(f: {
    label?: string
    agentName?: string
    command?: string
    cwd?: string
    projectPath?: string
}): string {
    if (f.label?.trim()) return f.label
    if (f.agentName) return f.agentName.toLowerCase()
    if (f.command?.trim()) return shortCommand(f.command)
    if (f.cwd && (!f.projectPath || !samePath(f.cwd, f.projectPath))) {
        const b = baseName(f.cwd)
        if (b) return b
    }
    return "shell"
}
