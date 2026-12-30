import { create } from "zustand"
import { ipcMessage } from "../../shared/ipcError"
import { toast } from "./toast"
import {
    applyTheme,
    resolveTheme,
    applyStyle,
    migrateAppearance,
    savedAccent,
    migrateSystemMatch,
    nextAppearance,
    DEFAULT_DARK_THEME,
    THEMES,
    type ThemeId,
    type StyleId,
    type DarkThemeId
} from "./themes"
import type { Pipeline, PipelineTrigger } from "./pipeline"
import type { SplitDir } from "./layout"
import type { BindMode } from "../../preload/index"
import type { RoutingRule } from "./routing"
import { SESSION_ID_RE } from "../../shared/paths"
import { IDEAS_DEFAULTS, normalizeIdeasSettings, type IdeasSettings } from "../../shared/ideas"
import { DEFAULT_MODELS, modelsOnLoad, normalizeModels } from "./models"
import { gitBashFile, normalizeEditorNumbers, normalizeTerminalNumbers, SCROLLBACK_DEFAULT } from "./termSettings"
import { portOr } from "../../shared/ports"

/**
 * How long a paired device may idle before it's dropped - 0 means never.
 * Typed as the exact policy values (not `number`) so a malformed value can't
 * reach `isExpired` at all from this boundary; `isExpired` itself (guards.ts)
 * also fails closed on a malformed ttlDays at runtime, since a settings.json
 * hand-edited or migrated from an older shape isn't type-checked either.
 */
export type DeviceTtlDays = 7 | 30 | 0

// A saved project layout. Leaves store the agent + its launch command (not a live
// terminal id) so a preset can be re-opened with fresh sessions.
export type PresetNode =
    | { kind: "leaf"; agentId: string; init?: string }
    | { kind: "split"; dir: SplitDir; children: PresetNode[] }
export interface PresetTab {
    name: string
    root: PresetNode
}
export interface WorkspacePreset {
    id: string
    projectId: string
    name: string
    tabs: PresetTab[]
}


export type ShellKind = "powershell" | "cmd" | "gitbash" | "wsl" | "custom"

/**
 * What each shell choice is called on screen. One map, because the shell menu,
 * Settings and a pane's own "Starting …" line all name the same five things and
 * three independent copies of the list is how they drift apart.
 */
export const SHELL_LABELS: Record<ShellKind, string> = {
    powershell: "PowerShell",
    cmd: "Command Prompt",
    gitbash: "Git Bash",
    wsl: "WSL",
    custom: "Custom shell"
}

/**
 * What a pane names while it has asked for a process and heard nothing back.
 *
 * An agent pane names the preset the user clicked ("Claude") rather than the
 * shell underneath it: that is the thing they asked for, and it is the one that
 * takes the measured ~12s. A plain shell names the shell. `agentId` is "" for a
 * shell pane, and stands in as the name for an agent whose preset was deleted
 * since launch - the id is still the thing being started, and beats naming a
 * shell the user never picked.
 *
 * `shell` is typed loose on purpose: it arrives from persisted state, so an
 * unknown kind is reachable and must not print `undefined` at the user.
 */
export function startingLabel(
    agentId: string,
    preset: { name: string } | undefined,
    shell: string
): string {
    if (agentId) return preset?.name.trim() || agentId
    return SHELL_LABELS[shell as ShellKind] ?? "shell"
}

/** How a startup command runs when launched. */
export type RunMode = "agent" | "normal"

/**
 * A launchable startup command. In "agent" mode it's an AI CLI session (Claude,
 * Codex, …) with prompts/orchestration/idle detection; in "normal" mode it's a
 * plain shell that auto-runs `command` (a dev server, a build, etc.).
 */
export interface AgentPreset {
    id: string
    name: string
    command: string
    resumeArgs: string
    /**
     * Template for resuming ONE known conversation by id; `{id}` is the CLI's
     * own session id. Distinct from `resumeArgs`, which is a continuation flag
     * that takes no argument and therefore reattaches to whatever the CLI last
     * recorded in the directory — the same conversation for every pane in a
     * repo. Absent or blank means this CLI cannot be resumed by id, and the
     * pane falls back to asking.
     */
    resumeIdArgs?: string
    badge: string
    /** Env var that, if set, makes this CLI bill pay-as-you-go instead of a subscription. */
    apiKeyEnv: string
    /** Default model to run this agent with (injected at spawn via modelEnv). "" = leave to the CLI. */
    model: string
    /** Env var that carries the model (e.g. ANTHROPIC_MODEL for Claude Code). */
    modelEnv: string
    /** "agent" = AI session; "normal" = plain shell that auto-runs the command. */
    runMode: RunMode
    /** Optional emoji/glyph shown on launcher cards and menus. "" = none. */
    icon: string
    /** Optional grouping label for pickers/launcher. "" = ungrouped. */
    category: string
    /**
     * The CLI takes a first prompt as a positional argument (`claude "task"`),
     * so a dispatched task can be launched with it instead of typed into the
     * agent once it looks ready. Absent: derived from the command (see
     * `acceptsPromptArg`), which is how presets saved before the field exist
     * pick it up. Only set after the CLI's behaviour has been checked.
     */
    promptArg?: boolean
}

/**
 * Only AI-mode presets can run a dispatched task, take a diff handoff, or
 * otherwise stand in for "an agent" — a normal-mode preset is a fixed shell
 * command with nothing to send a prompt to. Several call sites (task routing,
 * the diff handoff picker, the project strip's launch picker) each need this
 * same subset, and independently repeating the filter predicate makes its
 * correctness rest on every copy staying textually identical forever -
 * exactly the kind of drift that reintroduces the bug this distinction exists
 * to prevent. One function, called from all of them.
 */
export function aiModeAgents(agents: AgentPreset[]): AgentPreset[] {
    return agents.filter((a) => a.runMode !== "normal")
}

/**
 * The one agent that the terminal's `+ <agent>` button and Ctrl+Shift+Enter
 * both start.
 *
 * They used to compute it independently - the button skipped normal-mode
 * presets, the chord took `agents[0]` - so the moment a normal-mode command sat
 * first in Settings, a button and a keystroke advertised as the same thing
 * started two different processes. One function, called from both. Returns
 * undefined when there is nothing to start, which is also when the button is
 * not rendered: the chord does nothing rather than guessing at a command.
 */
export function primaryAgentPreset(agents: AgentPreset[]): AgentPreset | undefined {
    return aiModeAgents(agents)[0] ?? agents[0]
}

/**
 * Whether a one-click Resume has anything to resume for `preset` in a project
 * that has held the agent sessions in `pastAgentIds`.
 *
 * `resumeArgs` is a continuation flag (`claude --continue`): it reattaches to
 * whatever conversation the CLI itself last recorded in that directory. So it
 * only means something once a session running the SAME command has existed
 * here - offering it on a project with no history is a control for a thing that
 * does not exist, and it fails in the agent's own words rather than DevDeck's.
 *
 * Matched on the command, not the preset id, because several presets share one
 * (Claude and Claude Opus are both `claude`, and either one's session is what
 * `claude --continue` will pick up). An id with no surviving preset cannot be
 * shown to have run this command, so it does not count as history.
 */
export function canResumePreset(
    preset: AgentPreset | undefined,
    agents: AgentPreset[],
    pastAgentIds: string[]
): boolean {
    if (!preset?.resumeArgs) return false
    const cmd = preset.command.trim()
    // A preset with no command has nothing to resume, and matching on "" would
    // let any other command-less preset count as its history.
    if (!cmd) return false
    return pastAgentIds.some((id) => agents.find((a) => a.id === id)?.command.trim() === cmd)
}

/**
 * The curated starter set. Ships as the default for a fresh install and is the
 * source for the "Add recommended" action, which merges any of these an existing
 * config is missing. Model-pinned/skip-permissions variants exist to pair with
 * DevDeck features (parallel models via broadcast, skip-permissions in worktrees).
 */
/**
 * The recommended commands a config doesn't have yet — matched by id, or by the
 * same command + run mode, so adding them never creates a duplicate of something
 * the user already renamed. Pure so both the launcher and Settings can ask, and
 * so the dedupe rule is unit-testable.
 */
export function missingRecommended(agents: AgentPreset[]): AgentPreset[] {
    return (
        RECOMMENDED_COMMANDS.filter((r) => {
            const key = `${r.runMode}:${r.command.trim()}`
            return !agents.some((a) => a.id === r.id || `${a.runMode}:${a.command.trim()}` === key)
        })
            // Copies, not the canonical objects: RECOMMENDED_COMMANDS is also
            // DEFAULTS.agents, so handing out live references would let a caller
            // editing "their" preset rewrite the starter set for the whole app.
            .map((r) => ({ ...r }))
    )
}

export const RECOMMENDED_COMMANDS: AgentPreset[] = [
    { id: "claude", name: "Claude", command: "claude", resumeArgs: "--continue", resumeIdArgs: "--resume {id}", badge: "CLAUDE", apiKeyEnv: "ANTHROPIC_API_KEY", model: "", modelEnv: "ANTHROPIC_MODEL", runMode: "agent", icon: "✳", category: "AI Agents", promptArg: true },
    // No `claude-opus` here any more: a model is a launch choice (see models.ts),
    // so one Claude preset covers every model. Retired for NEW installs only -
    // an existing install's persisted `claude-opus` preset is never rewritten
    // or removed, and its model is seeded into "Models you use" on load.
    // Named for what it does, not for the mood of doing it: this preset runs
    // `--dangerously-skip-permissions`, so the agent edits and runs anything in
    // the project without asking. The name is the safety control here, and it
    // is the only place the risk is stated before the click. Kept in the
    // starter set deliberately (it pairs with worktrees) and labelled loudly.
    // Renaming it does NOT reach an existing install - `agents` is persisted,
    // and overwriting a name the user may have chosen would be worse - so the
    // durable marking is `isUnsafeAgent(command)`, which every surface derives
    // from the command line at render time.
    { id: "claude-yolo", name: "Claude (no permission prompts)", command: "claude --dangerously-skip-permissions", resumeArgs: "--continue", resumeIdArgs: "--resume {id}", badge: "BYPASS", apiKeyEnv: "ANTHROPIC_API_KEY", model: "", modelEnv: "ANTHROPIC_MODEL", runMode: "agent", icon: "⚡", category: "AI Agents", promptArg: true },
    { id: "codex", name: "Codex", command: "codex", resumeArgs: "resume", badge: "CODEX", apiKeyEnv: "OPENAI_API_KEY", model: "", modelEnv: "", runMode: "agent", icon: "◆", category: "AI Agents", promptArg: true },
    { id: "gemini", name: "Gemini", command: "gemini", resumeArgs: "", badge: "GEMINI", apiKeyEnv: "GEMINI_API_KEY", model: "", modelEnv: "", runMode: "agent", icon: "◇", category: "AI Agents" },
    { id: "dev", name: "Dev server", command: "npm run dev", resumeArgs: "", badge: "", apiKeyEnv: "", model: "", modelEnv: "", runMode: "normal", icon: "▶", category: "Dev Servers" },
    { id: "build", name: "Build", command: "npm run build", resumeArgs: "", badge: "", apiKeyEnv: "", model: "", modelEnv: "", runMode: "normal", icon: "⚒", category: "Build & Test" },
    { id: "test", name: "Test", command: "npm test", resumeArgs: "", badge: "", apiKeyEnv: "", model: "", modelEnv: "", runMode: "normal", icon: "✓", category: "Build & Test" }
]

/**
 * The `{id}` templates DevDeck ships, keyed by COMMAND rather than preset id —
 * the same reason `canResumePreset` matches on the command: a renamed or
 * duplicated Claude preset is still `claude`.
 *
 * Claude only. The Codex CLI installed on this machine has no `resume`
 * subcommand (it offers `--history` and `-v/--view <rollout>`), so shipping
 * `resume {id}` on the strength of the name would ship a command that fails on
 * first use. A CLI is added here after its flag has been run, not before.
 */
const KNOWN_RESUME_ID: Record<string, string> = {
    claude: "--resume {id}"
}

/** settings.json key recording that repairFlaggedResume has run on this install. */
const RESUME_REPAIR_KEY = "resumeRepairDone"

/** The "continue the last conversation here" flag, for the same CLIs. */
const KNOWN_CONTINUE: Record<string, string> = {
    claude: "--continue"
}

/**
 * CLIs whose first positional argument is an initial prompt, keyed by
 * executable. Gemini is left out: its positional argument has meant different
 * things across versions, and a CLI is added here after it has been checked.
 */
const KNOWN_PROMPT_ARG = new Set(["claude", "codex"])

/**
 * Whether a preset's CLI takes its first prompt as an argument. An explicit
 * `promptArg` wins; otherwise the command's executable decides, so a renamed
 * or duplicated Claude preset still qualifies and a custom CLI does not.
 */
export function acceptsPromptArg(preset: { command: string; promptArg?: boolean }): boolean {
    if (preset.promptArg !== undefined) return preset.promptArg
    const exe = preset.command.trim().split(/\s+/)[0]?.toLowerCase() ?? ""
    return KNOWN_PROMPT_ARG.has(exe.replace(/\.(exe|cmd)$/, ""))
}

/**
 * The executable a preset's command runs, lower-cased, without a path or a
 * .exe/.cmd suffix: "claude --dangerously-skip-permissions" -> "claude".
 */
function exeOf(command: string): string {
    const first = command.trim().split(/\s+/)[0] ?? ""
    return first
        .replace(/^["']|["']$/g, "")
        .split(/[\\/]/)
        .pop()!
        .toLowerCase()
        .replace(/\.(exe|cmd|bat|ps1)$/, "")
}

/** The command already picks its own conversation, so a resume flag must not be added to it. */
const PICKS_SESSION = /(^|\s)(--resume|-r|--continue|-c|--session-id|-p|--print)(\s|=|$)/

/**
 * The shipped resume-by-id template for a command, or "" if there is none.
 *
 * Matched on the EXECUTABLE, so a Claude preset carrying flags
 * (`claude --dangerously-skip-permissions`, `claude --model opus`) resumes like
 * plain `claude`: the CLI takes `--resume <id>` after any other flag. Matching
 * the whole command used to leave the permission-bypassing preset - the one
 * most sessions run - with no resume at all, while its conversation ids were
 * being recorded and never used.
 */
export function resumeIdArgsFor(command: string): string {
    if (PICKS_SESSION.test(command)) return ""
    return KNOWN_RESUME_ID[exeOf(command)] ?? ""
}

/**
 * One-time repair for installs whose Claude-with-flags presets were saved
 * before `resumeIdArgsFor` matched on the executable. The old load-time
 * migration wrote "" into those presets - which reads as the user's opt-out, so
 * nothing could ever fill it again. Run once (the caller records that it ran),
 * so a field the user clears afterwards stays cleared.
 *
 * Fills `resumeIdArgs` where it is empty and the template now exists, and
 * `resumeArgs` (`--continue`) where it is empty on the same presets.
 */
export function repairFlaggedResume<T extends { command: string; resumeArgs: string; resumeIdArgs?: string }>(
    agents: T[]
): { agents: T[]; changed: boolean } {
    let changed = false
    const out = agents.map((a) => {
        const tpl = resumeIdArgsFor(a.command)
        if (!tpl || a.command.trim().toLowerCase() === exeOf(a.command)) return a
        const next = { ...a }
        if (!a.resumeIdArgs) next.resumeIdArgs = tpl
        if (!a.resumeArgs && KNOWN_CONTINUE[exeOf(a.command)]) next.resumeArgs = KNOWN_CONTINUE[exeOf(a.command)]
        if (next.resumeIdArgs !== a.resumeIdArgs || next.resumeArgs !== a.resumeArgs) changed = true
        return next
    })
    return { agents: out, changed }
}

/** A session id is interpolated into a shell command line, so only a plain token passes. */

/**
 * The command that resumes one specific conversation, or undefined for "this
 * preset cannot".
 *
 * Undefined rather than a best effort, deliberately: every failure here
 * (no template, no placeholder, no id, an id with shell metacharacters) would
 * otherwise produce a command that launches and then does the wrong thing — a
 * bare uuid appended to `claude` is a prompt, not a resume.
 */
export function resumeByIdCommand(
    preset: { command: string; resumeIdArgs?: string },
    sessionId: string
): string | undefined {
    const cmd = preset.command.trim()
    const tpl = (preset.resumeIdArgs ?? "").trim()
    const id = sessionId.trim()
    if (!cmd || !tpl || !id || !tpl.includes("{id}")) return undefined
    if (!SESSION_ID_RE.test(id)) return undefined
    return `${cmd} ${tpl.replaceAll("{id}", id)}`
}

/**
 * Fill `resumeIdArgs` on presets written before the field existed.
 *
 * `??`, not `||`: an ABSENT field means "this settings.json predates the
 * feature" and is filled; an EMPTY STRING means the user cleared it in Settings
 * and is left alone. Collapsing the two would refill a field every time the
 * user emptied it, which is a setting that cannot be turned off.
 *
 * Narrow on purpose — only commands in KNOWN_RESUME_ID, only an absent value.
 */
export function migrateResumeIdArgs<T extends { command: string; resumeIdArgs?: string }>(
    agents: T[]
): T[] {
    return agents.map((a) => ({ ...a, resumeIdArgs: a.resumeIdArgs ?? resumeIdArgsFor(a.command) }))
}

/**
 * Patch one preset by index. A spread keeps an explicit `resumeIdArgs: ""`
 * (the user's opt-out) as an own key, so migrateResumeIdArgs leaves it alone.
 */
export function patchAgent<T>(agents: T[], index: number, patch: Partial<T>): T[] {
    return agents.map((a, idx) => (idx === index ? { ...a, ...patch } : a))
}

/** Default API-key env var per built-in agent (for migrating older saved settings). */
export const KNOWN_KEY_ENV: Record<string, string> = {
    claude: "ANTHROPIC_API_KEY",
    codex: "OPENAI_API_KEY",
    gemini: "GEMINI_API_KEY"
}

/** Default model env var per built-in agent. Only Claude Code's is well-known. */
export const KNOWN_MODEL_ENV: Record<string, string> = {
    claude: "ANTHROPIC_MODEL"
}

export interface Snippet {
    id: string
    name: string
    body: string
}

/** A per-project saved shell command, launchable as a sidebar chip. */
export interface SavedCommand {
    id: string
    name: string
    command: string
}

export interface GitAccount {
    id: string
    label: string
    name: string
    email: string
    sshCommand: string
    /** Host for HTTPS credential caching (e.g. github.com). The PAT itself is
     *  stored encrypted in the main process, never here. */
    host?: string
    /** HTTPS username paired with the PAT (GitHub ignores it; defaults to x-access-token). */
    username?: string
}

export interface SshProfile {
    id: string
    label: string
    host: string
    user: string
    port: string
    args: string
}

/**
 * Flags that hand an agent unattended write/exec authority over the repo.
 * Matched on the command line rather than on a preset id, so a hand-rolled
 * agent carrying one of these is flagged the same as the bundled YOLO preset.
 */
const PERMISSION_BYPASS = [
    "--dangerously-skip-permissions", // Claude Code
    "--yolo", // Gemini CLI / misc
    "--full-auto", // Codex
    "--auto-approve",
    "--dangerously-bypass-approvals-and-sandbox"
]

/** Claude Code's other spelling of the bypass: `--permission-mode bypassPermissions` (or `=`). */
const PERMISSION_MODE_BYPASS = /--permission-mode(\s+|=)["']?bypasspermissions/

/** True if this command lets an agent act without asking — show it as risky. */
export function isUnsafeAgent(command: string): boolean {
    const c = command.toLowerCase()
    return PERMISSION_BYPASS.some((f) => c.includes(f)) || PERMISSION_MODE_BYPASS.test(c)
}

/** Build an `ssh` command line from a profile. */
export function sshCommand(p: SshProfile): string {
    const parts = ["ssh"]
    if (p.port && p.port !== "22") parts.push("-p", p.port)
    if (p.args.trim()) parts.push(p.args.trim())
    parts.push((p.user ? p.user + "@" : "") + p.host)
    return parts.join(" ")
}

/**
 * One agent session, for the usage/activity dashboard. DevDeck spawns the CLI
 * rather than calling an API, so we can't see tokens or dollars — what we *can*
 * record honestly is which agent ran, in which project, and for how long.
 */
export interface UsageEvent {
    id: string
    agentId: string
    projectId: string
    /**
     * The directory the session actually ran in — the project's path, or its own
     * worktree if it was started isolated. `projectId` cannot stand in for this:
     * a worktree is a different absolute path and therefore a different Claude
     * Code transcript folder, so two sessions on the same project but in
     * different worktrees never share a cost. Optional because events written
     * before this field existed do not have it; see
     * `runRecorder.attributionReason` for how those are read (fail closed).
     */
    cwd?: string
    startedAt: number
    endedAt?: number
}

/** Keep the log bounded — the dashboard only needs recent history. */
export const USAGE_LOG_CAP = 1000

export interface AppSettings {
    terminal: {
        shell: ShellKind
        customShellPath: string
        fontFamily: string
        fontSize: number
        /** Restored agent panes relaunch into their own conversation without a click. */
        autoResumeAgents: boolean
        /**
         * Shell panes save their output (userData/scrollback) and show it,
         * dimmed, when DevDeck reopens. Off deletes what is saved.
         */
        persistShellOutput: boolean
        /** Ctrl+C copies when text is selected, else interrupts (Windows Terminal). Off: always interrupts. */
        ctrlCCopies: boolean
        /** Ask before a multi-line paste into a shell that would run each line as typed. */
        confirmMultilinePaste: boolean
        /** Git Bash's bash.exe; "" = use the one main finds (termSettings.gitBashFile). */
        gitBashPath: string
        /** Lines each pane keeps above the screen (termSettings bounds). */
        scrollback: number
    }
    editor: {
        fontSize: number
        tabSize: number
        wordWrap: boolean
        minimap: boolean
    }
    agents: AgentPreset[]
    agentIdleMs: number
    snippets: Snippet[]
    pipelines: Pipeline[]
    triggers: PipelineTrigger[]
    gitAccounts: GitAccount[]
    sshProfiles: SshProfile[]
    appearance: {
        theme: ThemeId
        style: StyleId
        accent: string
        /** Follow the OS light/dark setting (Washi when light, `darkTheme` when dark). Off by default. */
        matchSystem: boolean
        /** The dark theme Match system uses; also the last dark theme picked by hand. */
        darkTheme: DarkThemeId
    }
    remote: {
        enabled: boolean
        port: number
        /** Which interface to bind — see `chooseBind` in main/guards.ts. */
        bind: BindMode
        /** Idle-expiry window for paired devices, in days (0 = never). */
        deviceTtlDays: DeviceTtlDays
        /** Serve over HTTPS/WSS with a self-signed cert. */
        tls: boolean
    }
    /**
     * DevDeck's own MCP server: lets agent CLIs pull context (query the project's
     * database) instead of us pasting it into the prompt. Loopback-only and
     * read-only, but a listening port is still a surface — off by default.
     */
    mcpServer: {
        enabled: boolean
        port: number
        token: string
        /**
         * Whether DevDeck has asked, once, to turn this on so its Claude panes
         * can report their own state (hooksConsent.ts). Set by either answer:
         * "Not now" is remembered, and the Settings toggle is the way back.
         */
        hooksAsked?: boolean
    }
    /** Upstream corporate proxy, injected into spawned terminals + child processes. */
    proxy: {
        enabled: boolean
        /** Proxy URL, e.g. http://proxy.corp:8080 (may embed user:pass@). */
        url: string
        /** Comma-separated hosts to bypass (NO_PROXY). */
        noProxy: string
        /** Path to an extra CA cert bundle (NODE_EXTRA_CA_CERTS) for TLS-intercepting proxies. */
        caPath: string
    }
    /** Attention notifications when an agent needs you. */
    notifications: {
        /** Native OS desktop notification (loud "attention" tier). */
        desktop: boolean
        /** Short audible beep on the loud "attention" tier (bell / blocked). */
        sound: boolean
        /** Short beep on the soft "waiting" tier (agent finished a turn). Off by default. */
        waitingSound: boolean
        /**
         * Desktop notification when an agent finishes a turn while the DevDeck
         * window is not focused. On by default: without it an agent that is
         * done never reaches someone who has stepped away.
         */
        waitingDesktop: boolean
    }
    workspacePresets: WorkspacePreset[]
    usageLog: UsageEvent[]
    /** User-defined launchable shell commands, per project id. */
    projectCommands: Record<string, SavedCommand[]>
    /** Rules that pick which agent preset dispatches a task-board card. */
    routingRules: RoutingRule[]
    /** Agent used when no routing rule matches. "" = fall back to agents[0]. */
    defaultAgentId: string
    /** Ideas report toggles and model. Old settings.json files lack the key and load as IDEAS_DEFAULTS. */
    ideas: IdeasSettings
    /** "Models you use": the launch popover's model choices. See models.ts. */
    models: string[]
}

/**
 * Whether `load()` has applied settings.json (or found none). Module-level and
 * read synchronously by a caller that must not act on the DEFAULTS this store
 * starts on: the hooks-consent question would otherwise be asked of a user who
 * already answered it, whenever a restored pane mounts before settings load.
 */
/**
 * Whether the OS is in dark mode, as main last reported it.
 *
 * Not `prefers-color-scheme`: main sets `nativeTheme.themeSource` so the native
 * title bar follows the painted theme, and from then on Chromium answers that
 * query with OUR choice - Match system would read back its own output and never
 * flip again. Main reads the real setting (the registry on Windows, see
 * main/osScheme.ts) and pushes changes while Match system is on. Until main has
 * answered (and in a test, with no bridge) this is the media query, which is
 * still the OS's answer before main has set anything.
 */
let osDarkKnown: boolean | null = null
function osPrefersDark(): boolean {
    if (osDarkKnown !== null) return osDarkKnown
    try {
        return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches
    } catch {
        return false
    }
}

/** Ask main for the OS scheme once, before load() derives the first paint. */
async function fetchOsScheme(): Promise<void> {
    try {
        const v = await window.api?.theme?.osDark()
        if (typeof v === "boolean") osDarkKnown = v
    } catch {
        /* keep the media-query fallback */
    }
}

let schemeWatched = false
/** Listen for OS light/dark changes from main, once per renderer - load() can run again. */
function watchSystemScheme(onChange: () => void): void {
    if (schemeWatched || typeof window === "undefined" || !window.api?.theme) return
    schemeWatched = true
    window.api.theme.onOsScheme((dark) => {
        osDarkKnown = dark
        onChange()
    })
}

/**
 * Paint a theme, and tell main which way the native title bar should go and
 * whether to keep reporting the OS scheme (only Match system needs it, so the
 * registry is not polled for anyone else).
 */
function paintTheme(a: { theme: ThemeId; accent: string; matchSystem: boolean }): void {
    applyTheme(a.theme, a.accent)
    try {
        const painted = resolveTheme(a.theme)
        // The id too, so main repaints the window background behind the page.
        window.api?.theme?.setTitleBar(painted.mode, a.matchSystem, painted.id)
    } catch {
        /* no bridge (a test): there is no title bar either */
    }
}

let settingsApplied = false
export function settingsLoaded(): boolean {
    return settingsApplied
}

/** Test seam: `load()` needs the whole bridge, and a store test needs only this flag. */
export function __setSettingsLoadedForTest(v: boolean): void {
    settingsApplied = v
}

function generateToken(): string {
    const bytes = new Uint8Array(24)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

export const IDLE_MIN = 300
// No practical ceiling - this is "how long before we call an agent quiet", not a
// claim that it finished. Bounded only so a typo cannot disable the signal.
export const IDLE_MAX = 600_000
/**
 * How long an agent must be silent before DevDeck calls it quiet.
 *
 * Raised from 1000 ms in the same change that stopped visibility deciding the
 * classification. At one second, every tool call and every API round trip
 * crossed the threshold and read as a finished turn — which was tolerable only
 * while looking at a pane suppressed the signal entirely. Now that a watched
 * session flips like an unwatched one, the threshold has to describe a real
 * pause rather than a network hop.
 */
export const DEFAULT_IDLE_MS = 6000

/** A usable idle threshold, whatever the input. Junk falls back to the default. */
export function clampIdleMs(ms: unknown): number {
    if (typeof ms !== "number" || !Number.isFinite(ms)) return DEFAULT_IDLE_MS
    return Math.min(IDLE_MAX, Math.max(IDLE_MIN, Math.ceil(ms)))
}

/**
 * What the "Quiet after (ms)" input renders: the half-typed draft while the
 * field is being edited, the stored value when it is not.
 *
 * The field is edited as TEXT and clamped only on commit. Clamping a controlled
 * numeric input on every keystroke makes it fight the user: typing 2500 clamps
 * the first "2" to 300, repaints, and appends the remaining digits to THAT - so
 * no value whose first digit falls below the floor can be typed, and the field
 * can never be cleared to start again.
 */
export function idleFieldValue(draft: string | null, stored: number): string {
    return draft ?? String(stored)
}

/**
 * The value to store when the field commits (blur / Enter). Anything unusable -
 * an empty field, a stray letter - keeps the last good value rather than
 * snapping to the default, which would silently discard a setting the user
 * chose. What IS stored is always clamped, so the loose typing above never
 * reaches the idle timer.
 */
export function commitIdleMs(draft: string | null, stored: number): number {
    if (draft === null) return stored
    const text = draft.trim()
    if (!text) return stored
    const parsed = Number(text)
    if (!Number.isFinite(parsed)) return stored
    return clampIdleMs(parsed)
}

const DEFAULTS: AppSettings = {
    terminal: {
        shell: "powershell",
        customShellPath: "",
        fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
        fontSize: 13,
        autoResumeAgents: true,
        persistShellOutput: true,
        ctrlCCopies: true,
        confirmMultilinePaste: true,
        gitBashPath: "",
        scrollback: SCROLLBACK_DEFAULT
    },
    editor: {
        fontSize: 13,
        tabSize: 4,
        wordWrap: false,
        minimap: false
    },
    agents: RECOMMENDED_COMMANDS,
    agentIdleMs: DEFAULT_IDLE_MS,
    snippets: [
        {
            id: "review",
            name: "review",
            body: "Review my recent changes for correctness, bugs, and clarity. Be concise."
        },
        {
            id: "explain",
            name: "explain",
            body: "Explain how this works and call out anything risky or surprising."
        },
        {
            id: "commit",
            name: "commit",
            body: "Stage the changes and commit with a clear conventional-commit message."
        }
    ],
    pipelines: [
        {
            id: "ship",
            name: "Investigate → Fix → Verify",
            steps: [
                {
                    id: "s1",
                    title: "Investigate",
                    agentId: "claude",
                    prompt: "Investigate the issue I just described. Find the root cause and the exact files/lines involved. Don't change anything yet - report findings.",
                    fresh: false
                },
                {
                    id: "s2",
                    title: "Implement the fix",
                    agentId: "claude",
                    prompt: "Now implement the smallest correct fix for the root cause you found. Keep the change focused.",
                    fresh: false
                },
                {
                    id: "s3",
                    title: "Verify",
                    agentId: "claude",
                    prompt: "Run the tests and a typecheck. If anything fails, fix it and re-run until green. Summarize what changed.",
                    fresh: false,
                    // Only finish if the output shows no failures; otherwise re-run.
                    gate: { mode: "absent", pattern: "FAIL", retries: 2, onFail: "stop" }
                }
            ]
        }
    ],
    triggers: [],
    gitAccounts: [],
    sshProfiles: [],
    appearance: {
        theme: "slate",
        style: "modern",
        // The theme's own default, not a copy of it: a literal here drifted
        // once already (DEFAULT_ACCENT named Sumi's accent long after Slate
        // became the default).
        accent: THEMES.slate.accent,
        matchSystem: false,
        darkTheme: DEFAULT_DARK_THEME
    },
    remote: {
        enabled: false,
        port: 7420,
        // A brand-new install has no tailnet-down legacy behaviour to preserve,
        // so it gets the private option outright. An existing install migrates
        // to "auto" instead — see the one-way migration in load() below.
        bind: "tailscale",
        deviceTtlDays: 30,
        tls: false
    },
    mcpServer: {
        enabled: false,
        port: 8787,
        token: ""
    },
    proxy: {
        enabled: false,
        url: "",
        noProxy: "",
        caPath: ""
    },
    notifications: {
        desktop: true,
        sound: false,
        waitingSound: false,
        waitingDesktop: true
    },
    workspacePresets: [],
    usageLog: [],
    projectCommands: {},
    routingRules: [],
    defaultAgentId: "",
    ideas: { ...IDEAS_DEFAULTS },
    models: [...DEFAULT_MODELS]
}

interface SettingsState extends AppSettings {
    /**
     * Which listener run this is: bumped on every start or stop DevDeck asks
     * of the MCP server. Main mints a new hook secret per start, so a Claude
     * pane hooked under an older run can no longer be heard (hookProgress.ts
     * `epoch`). Runtime-only; never persisted.
     */
    listenerEpoch: number
    settingsOpen: boolean
    /** Section to land on when opening Settings (null = keep the last one). */
    settingsSection: string | null
    /**
     * A setting to scroll to, focus and mark once its section is open - the
     * control's DOM id from settingsIndex.ts (the palette's setting rows), or
     * null. Runtime-only.
     */
    settingsFocus: string | null
    /**
     * Bumped by every openSettings, so a deep link to the section the store
     * already names still lands when the user has since moved the modal's
     * nav (local state) elsewhere. Runtime-only.
     */
    settingsRequest: number
    /**
     * The verbatim refusal reason from the last `server:start` attempt (e.g.
     * "No tailnet address found…"), or null when the last attempt succeeded /
     * none has run yet. Not persisted — this is transient UI state, not a
     * setting. Task 5's panel shows this string as-is, unparaphrased.
     */
    remoteBindError: string | null
    /**
     * Git Bash as main found it: undefined (not asked yet), null (looked, none
     * found), or the bash.exe path. Runtime-only; the machine is the source.
     */
    detectedGitBash: string | null | undefined
    flush: () => void
    load: () => Promise<void>
    setTerminal: (patch: Partial<AppSettings["terminal"]>) => void
    setEditor: (patch: Partial<AppSettings["editor"]>) => void
    setAgents: (agents: AgentPreset[]) => void
    /** Merge in the recommended commands not already configured; returns how many. */
    addRecommended: () => number
    setAgentIdleMs: (ms: number) => void
    setSnippets: (snippets: Snippet[]) => void
    setPipelines: (pipelines: Pipeline[]) => void
    setTriggers: (triggers: PipelineTrigger[]) => void
    setGitAccounts: (accounts: GitAccount[]) => void
    setSshProfiles: (profiles: SshProfile[]) => void
    agentById: (id: string) => AgentPreset | undefined
    setAppearance: (patch: Partial<AppSettings["appearance"]>) => void
    /** Re-derive the theme from the OS scheme when Match system is on. Called by the OS listener. */
    syncSystemScheme: () => void
    setRemote: (patch: Partial<AppSettings["remote"]>) => void
    /**
     * Apply the current remote config immediately (bypassing the debounce
     * `setRemote` uses so a burst of edits — e.g. typing in the Port field —
     * doesn't fire a stop/start pair per keystroke) and update
     * `remoteBindError` from the outcome. The single path both the settings
     * store and an explicit "Restart remote" button use, so there is exactly
     * one place that can leave `remoteBindError` stale or out of order.
     */
    restartServer: () => Promise<void>
    setMcpServer: (patch: Partial<AppSettings["mcpServer"]>) => void
    /**
     * Turn the listener on and WAIT for it to bind (and for main to write the
     * Claude hooks file) before resolving - the consent path spawns a pane right
     * after, and that pane must find the server up. One start, not
     * `setMcpServer`'s fire-and-forget plus a second awaited one: two
     * overlapping starts race for the port. Resolves whether it is running.
     */
    enableMcpServerNow: () => Promise<boolean>
    setProxy: (patch: Partial<AppSettings["proxy"]>) => void
    setNotifications: (patch: Partial<AppSettings["notifications"]>) => void
    setWorkspacePresets: (presets: WorkspacePreset[]) => void
    /** Record the start of an agent session (id = the pty/term id). */
    logUsageStart: (id: string, agentId: string, projectId: string, cwd?: string) => void
    /** Stamp an agent session as ended. No-op if unknown/already ended. */
    logUsageEnd: (id: string) => void
    /** Replace a project's saved commands. */
    setProjectCommands: (projectId: string, commands: SavedCommand[]) => void
    setRoutingRules: (rules: RoutingRule[]) => void
    setDefaultAgentId: (id: string) => void
    setModels: (models: string[]) => void
    setIdeas: (patch: Partial<IdeasSettings>) => void
    resetAll: () => void
    openSettings: (section?: string, focusId?: string) => void
    closeSettings: () => void
    /**
     * Resolve the configured shell to a launchable file + args (Windows), or
     * `null` when the selection cannot be honoured.
     *
     * `null` is a **refusal the caller must handle**, not a fallback. It used to
     * return `{ file: "" }` for a `custom` shell with a blank path, and `pty.ts`
     * reads `opts.shell?.file ? opts.shell : defaultShell()` — so a blank custom
     * path silently launched PowerShell instead of the shell the user picked,
     * and nothing ever said the setting had done nothing.
     */
    resolveShell: (kind?: ShellKind) => { file: string; args: string[] } | null
}

export const useSettings = create<SettingsState>((set, get) => {
    // `load()` is fire-and-forget from App.tsx's mount effect, which also
    // wires `beforeunload -> flush()`. Without this flag, closing the window
    // while that IPC round-trip is still in flight would flush() the
    // still-DEFAULTS in-memory state (load()'s `set()` hasn't run yet) over
    // settings.json, wiping every real setting on disk - not just the legacy
    // remote.token this task was migrating. No save may run until `load()`
    // has actually applied whatever settings.json holds (or confirmed there
    // is none, for a genuinely fresh install).
    let loaded = false
    // I3: a legacy `remote.token` that has NOT yet been confirmed migrated
    // (migrateLegacyToken returned false, or threw) - held here so `writeNow`
    // can re-attach it below. The in-memory `remote` object has no `token`
    // field once constructed (see `load()`), so without this, the very next
    // persist() from ANY unrelated settings change - not just a retried
    // migration - would rewrite settings.json with no token to retry from.
    // Set in `load()`; cleared once migration is confirmed.
    let unmigratedLegacyToken: string | null = null
    // Everything settings.json held at load(), verbatim - so a key this build
    // does not model is written back untouched instead of being dropped.
    //
    // `writeNow` used to save a fixed 24-key destructure of the store, which
    // meant any other key on disk was pruned by omission on the very next save
    // - from an unrelated theme tweak, not from anything the user did to that
    // data. Invisible to the typecheck (the payload is `unknown` at the
    // bridge) and to every spec. That is what made the D1 ruling "orphan the
    // keys, do not prune user data" impossible to honour: deleting a store
    // slice deleted the user's data with it, and an upgrade-then-downgrade
    // came back empty.
    //
    // Spread FIRST in `writeNow`, so a modelled key always wins and this can
    // only ever re-add what would otherwise be lost. Nested keys are not
    // merged: a modelled top-level key replaces its whole object (`remote`
    // relies on that to shed the legacy plaintext token).
    let retained: Record<string, unknown> = {}
    // Debounced - accent dragging and rapid edits shouldn't hammer the disk.
    let persistTimer: ReturnType<typeof setTimeout> | null = null
    const writeNow = (): void => {
        if (!loaded) {
            // Should only ever fire for the in-flight window between mount
            // and load() resolving - a save request that lands there is
            // silently dropped rather than wiping settings.json (see the
            // comment above `loaded`), but "silently" made it undiagnosable
            // if that window is ever wider than expected.
            console.warn("[settings] save requested before load() completed - dropped")
            return
        }
        const { terminal, editor, agents, agentIdleMs, snippets, pipelines, triggers, gitAccounts, sshProfiles, appearance, remote, mcpServer, proxy, notifications, workspacePresets, usageLog, projectCommands, routingRules, defaultAgentId, ideas, models } = get()
        // Re-attach an unconfirmed legacy token so it survives THIS write too
        // - not just the one migration flush() was supposed to make happen.
        // Any other setting changing (a theme tweak, a new snippet) calls
        // persist(), and without this, that unrelated save would carry the
        // no-token `remote` shape to disk and the legacy value would be gone
        // for good on the next launch, with nothing left to retry.
        const remoteOut = unmigratedLegacyToken ? { ...remote, token: unmigratedLegacyToken } : remote
        window.api.settings.save({ ...retained, terminal, editor, agents, agentIdleMs, snippets, pipelines, triggers, gitAccounts, sshProfiles, appearance, remote: remoteOut, mcpServer, proxy, notifications, workspacePresets, usageLog, projectCommands, routingRules, defaultAgentId, ideas, models })
    }
    const persist = (): void => {
        if (persistTimer) clearTimeout(persistTimer)
        persistTimer = setTimeout(writeNow, 300)
    }
    const flush = (): void => {
        if (persistTimer) {
            clearTimeout(persistTimer)
            persistTimer = null
        }
        writeNow()
    }

    // Reflect the remote config into the actual server (start/stop).
    //
    // Stops the old server before attempting the new config, rather than
    // relying solely on server.ts's own internal stop-then-start: that
    // internal stop only runs once the new bind has been validated, so if the
    // new config is refused (e.g. "tailscale" requested, tailnet down), a
    // caller that skipped this explicit stop would leave whatever was already
    // running - potentially a wider bind from before this was an explicit
    // choice - listening while the UI shows the (rejected) new config. Stopping
    // first means a refusal leaves nothing running: fail closed, not stale-open.
    //
    // `applySeq` guards against out-of-order completions: two overlapping
    // stop/start pairs (e.g. two edits close together) can resolve in either
    // order, and only the result belonging to the MOST RECENT attempt should
    // ever land in `remoteBindError` - an older attempt's late-arriving result
    // must not overwrite a newer one's.
    let applySeq = 0
    const doApplyServer = async (): Promise<void> => {
        const mySeq = ++applySeq
        const { enabled, port, bind, deviceTtlDays, tls } = get().remote
        await window.api.server.stop()
        if (!enabled) {
            if (mySeq === applySeq) set({ remoteBindError: null })
            return
        }
        try {
            const result = await window.api.server.start({ port, bind, deviceTtlDays, tls })
            if (mySeq === applySeq) {
                set({ remoteBindError: result.ok ? null : (result.reason ?? "Failed to start.") })
            }
        } catch (err) {
            if (mySeq === applySeq) set({ remoteBindError: ipcMessage(err, "Failed to start.") })
        }
    }
    // Debounced: `setRemote` fires on every keystroke in fields like Port, and
    // without this each one would fire its own stop/start pair against the
    // real server. Collapses a burst into the one attempt after edits settle.
    let applyServerTimer: ReturnType<typeof setTimeout> | null = null
    const applyServer = (): void => {
        if (applyServerTimer) clearTimeout(applyServerTimer)
        applyServerTimer = setTimeout(() => void doApplyServer(), 300)
    }

    // Debounced like applyServer: the toggle and the port both land here, and
    // a burst of edits must not stop and restart the listener once per edit.
    // The epoch moves with the real start/stop, not with the edit: a hook that
    // reaches the old listener inside the debounce window was heard, and the
    // restart that mints a new secret is what makes a pane unheard.
    let applyMcpTimer: ReturnType<typeof setTimeout> | null = null
    const applyMcpServer = (): void => {
        if (applyMcpTimer) clearTimeout(applyMcpTimer)
        applyMcpTimer = setTimeout(doApplyMcpServer, 300)
    }
    const doApplyMcpServer = (): void => {
        applyMcpTimer = null
        set((s) => ({ listenerEpoch: s.listenerEpoch + 1 }))
        const { enabled, port, token } = get().mcpServer
        if (enabled && token) void window.api.mcpsrv.start({ port, token })
        else void window.api.mcpsrv.stop()
    }

    // Push the enabled file-triggers to the main-process watcher.
    const applyTriggers = (): void => {
        window.api.triggers.apply(get().triggers.filter((t) => t.enabled))
    }

    // Reflect the proxy config into the main process's env, so newly-spawned
    // terminals + child processes (npm/git/dotnet) inherit it.
    const applyProxy = (): void => {
        window.api.netproxy.apply(get().proxy)
    }

    return {
        ...DEFAULTS,
        listenerEpoch: 0,
        settingsOpen: false,
        settingsSection: null,
        settingsFocus: null,
        settingsRequest: 0,
        remoteBindError: null,
        detectedGitBash: undefined,
        flush,

        load: async () => {
            // Asked once, in parallel with the settings read; a failure is
            // "could not find out", which the menu renders as not found.
            void Promise.resolve()
                .then(() => window.api.shell.gitBash())
                .then(
                    (p) => set({ detectedGitBash: typeof p === "string" ? p : null }),
                    () => set({ detectedGitBash: null })
                )
            const raw = (await window.api.settings.load()) as Partial<AppSettings> | null
            // See repairFlaggedResume: once per install, recorded in a key this
            // build does not otherwise model (it rides `retained` to disk).
            let repaired = false
            const repairOnce = <T extends AgentPreset>(agents: T[]): T[] => {
                if (retained[RESUME_REPAIR_KEY] === true) return agents
                retained[RESUME_REPAIR_KEY] = true
                const r = repairFlaggedResume(agents)
                // Written even when nothing changed, so the marker lands and
                // the repair never runs again.
                repaired = true
                return r.agents
            }
            if (raw) {
                // See `retained`: hold every key on disk so the ones this build
                // no longer models survive the next save. Captured before
                // anything below narrows or migrates, and a shallow copy so a
                // later mutation of `raw` cannot reach the save payload.
                retained =
                    typeof raw === "object" && !Array.isArray(raw)
                        ? { ...(raw as Record<string, unknown>) }
                        : {}
                // Pre-Task-4 settings.json shapes carry a plaintext remote.token
                // that no longer exists on AppSettings["remote"] - read it off the
                // raw payload directly. One-way migration: hand it to main once so
                // it becomes the pairing token, then let the write below drop it
                // from settings.json (the new `remote` object below has no token
                // field at all, so the next save can no longer carry it forward).
                const legacyRemote = raw.remote as
                    | (Partial<AppSettings["remote"]> & { token?: string })
                    | undefined
                // Awaited (not fire-and-forget) and gated on the RETURN VALUE,
                // not merely on the promise resolving without throwing: the
                // flush below is what actually erases the plaintext token from
                // disk, on a separate IPC channel from this invoke, and
                // `migrateLegacyToken` can resolve `false` (declined - a
                // *different* pairing token already exists) without throwing
                // at all. Treating "didn't throw" as "migrated" would flush a
                // legacy token that was never actually adopted.
                //
                // The resolved-`false` and thrown cases are NOT the same
                // outcome, and must not be retained alike. A thrown error is a
                // transient, unrecoverable *write* failure - the token is
                // still the live one, worth retrying on the next load, so
                // `unmigratedLegacyToken` (I3) holds onto it: the in-memory
                // `remote` object built below has no `token` field once
                // migration doesn't succeed here, and `writeNow` re-attaches
                // this value to every save until a later load's migration
                // finally confirms. Without it, the NEXT unrelated settings
                // change (not even a retried migration - any save at all)
                // would persist the no-token shape to disk, and a later load
                // would find no token left to retry with at all.
                //
                // A resolved `false`, in contrast, means a *different* pairing
                // token already exists - this legacy token is PERMANENTLY
                // declined and will never adopt on a later load either (see
                // the comment in the `if (!legacyMigrated)` branch below).
                // Retaining it in that case, as a single `legacyMigrated ?
                // null : legacyRemote.token` once did, meant a dead plaintext
                // legacy token got rewritten into settings.json on every save,
                // forever, with no path to removal - and if `remote-devices.json`
                // were ever lost or corrupted, the next launch would find an
                // empty pairing token and silently adopt that stale,
                // possibly-leaked value as the live one again.
                let legacyMigrated = false
                let migrationThrew = false
                if (legacyRemote?.token) {
                    try {
                        legacyMigrated = await window.api.devices.migrateLegacyToken(legacyRemote.token)
                        if (!legacyMigrated) {
                            // Resolved false, not thrown: a *different* pairing
                            // token already exists (e.g. a Settings visit
                            // minted one after an earlier write failure), so
                            // this legacy token is now PERMANENTLY declined -
                            // it will never adopt on a later load either, and
                            // a phone that bookmarked the old URL is locked
                            // out with no signal today. Surfacing it here at
                            // least makes the lockout diagnosable.
                            console.warn(
                                "[settings] legacy remote.token was not migrated - a different pairing token already exists, so this device is permanently declined and any bookmarked phone using the old token will need to re-pair"
                            )
                        }
                    } catch (err) {
                        migrationThrew = true
                        console.error(
                            "[settings] failed to migrate legacy remote.token - leaving it in settings.json until this succeeds:",
                            err
                        )
                    }
                    // Retain the token ONLY on the throw path - a resolved
                    // `false` is a permanent decline, not a retry candidate.
                    unmigratedLegacyToken = migrationThrew ? legacyRemote.token : null
                } else {
                    unmigratedLegacyToken = null
                }
                set({
                    // Clamped on the way in: a font size of 0 saved before the
                    // field was bounded blanked every pane on every launch.
                    terminal: normalizeTerminalNumbers({ ...DEFAULTS.terminal, ...raw.terminal }, DEFAULTS.terminal),
                    editor: normalizeEditorNumbers({ ...DEFAULTS.editor, ...raw.editor }, DEFAULTS.editor),
                    agents: repairOnce(migrateResumeIdArgs(
                        (raw.agents?.length ? raw.agents : DEFAULTS.agents).map((a) => ({
                            ...a,
                            apiKeyEnv: a.apiKeyEnv ?? KNOWN_KEY_ENV[a.id] ?? "",
                            model: a.model ?? "",
                            modelEnv: a.modelEnv ?? KNOWN_MODEL_ENV[a.id] ?? "",
                            // Pre-existing presets are all AI agents; new fields default in.
                            runMode: a.runMode ?? "agent",
                            icon: a.icon ?? "",
                            category: a.category ?? ""
                        }))
                    )),
                    agentIdleMs: clampIdleMs(raw.agentIdleMs),
                    snippets: raw.snippets ?? DEFAULTS.snippets,
                    pipelines: raw.pipelines ?? DEFAULTS.pipelines,
                    triggers: raw.triggers ?? DEFAULTS.triggers,
                    gitAccounts: raw.gitAccounts ?? DEFAULTS.gitAccounts,
                    sshProfiles: raw.sshProfiles ?? DEFAULTS.sshProfiles,
                    // A settings.json written before the 84-skin cut can still name
                    // a deleted theme or style; migrateAppearance lands those on the
                    // defaults before anything else reads them.
                    // darkTheme from disk only, not DEFAULTS: when it was never
                    // saved, migrateSystemMatch seeds it from a dark current theme.
                    appearance: migrateSystemMatch({
                        ...migrateAppearance({
                            ...DEFAULTS.appearance,
                            ...raw.appearance,
                            accent: savedAccent(raw.appearance)
                        }),
                        darkTheme: raw.appearance?.darkTheme
                    }),
                    remote: {
                        enabled: legacyRemote?.enabled ?? DEFAULTS.remote.enabled,
                        // A 0 or 99999 saved before the field was validated
                        // loads as the default rather than reaching listen().
                        port: portOr(legacyRemote?.port, DEFAULTS.remote.port),
                        // An existing install that had actually turned remote
                        // ON migrates to "auto": today's behaviour (bind
                        // wherever it lands) keeps working, and the panel
                        // invites an explicit choice away from it. An install
                        // that has `raw.remote` (so it isn't brand-new) but
                        // never enabled remote has no bind behaviour to
                        // preserve at all - there is nothing "today's
                        // behaviour" even means for it - so it gets the safe
                        // default outright, same as a fresh install. A
                        // genuinely brand-new install (no `raw.remote`,
                        // `legacyRemote` itself undefined) never reaches this
                        // branch either way and keeps DEFAULTS.remote.bind.
                        bind: legacyRemote?.bind ?? (legacyRemote?.enabled ? "auto" : "tailscale"),
                        deviceTtlDays: legacyRemote?.deviceTtlDays ?? DEFAULTS.remote.deviceTtlDays,
                        tls: legacyRemote?.tls ?? DEFAULTS.remote.tls
                    },
                    mcpServer: {
                        ...DEFAULTS.mcpServer,
                        ...raw.mcpServer,
                        port: portOr(raw.mcpServer?.port, DEFAULTS.mcpServer.port)
                    },
                    proxy: { ...DEFAULTS.proxy, ...raw.proxy },
                    notifications: { ...DEFAULTS.notifications, ...raw.notifications },
                    workspacePresets: raw.workspacePresets ?? DEFAULTS.workspacePresets,
                    // Fresh process → no pty is actually running, so any event left
                    // open by a previous run is stale. Close it at its start time so
                    // it counts as a launch without inflating "running now".
                    // Array.isArray, not `??`: a truthy non-array usageLog threw
                    // here, before `loaded = true` below - which meant every save
                    // for the rest of the session was silently dropped, every
                    // launch, with the only evidence a console.warn nobody sees in
                    // a packaged build. Same mechanism as the workspace loader.
                    usageLog: (Array.isArray(raw.usageLog) ? raw.usageLog : DEFAULTS.usageLog).map(
                        (e) => (e.endedAt ? e : { ...e, endedAt: e.startedAt })
                    ),
                    projectCommands: raw.projectCommands ?? DEFAULTS.projectCommands,
                    routingRules: raw.routingRules ?? DEFAULTS.routingRules,
                    defaultAgentId: raw.defaultAgentId ?? DEFAULTS.defaultAgentId,
                    // Absent in files written before the Ideas report; normalize also
                    // repairs a hand-edited bad model or a non-boolean toggle.
                    ideas: normalizeIdeasSettings(raw.ideas),
                    // Seeded from the presets on disk, not the migrated ones: the
                    // list is additive and reads what the user actually has.
                    models: modelsOnLoad(raw.models, Array.isArray(raw.agents) && raw.agents.length ? raw.agents : DEFAULTS.agents)
                })
                // Only from here on does the in-memory state actually reflect
                // settings.json, so only from here on may a save run at all -
                // see `loaded`'s comment above `writeNow`. Set BEFORE the
                // flush() below (not after), since that flush is itself a
                // save and must not be silently dropped by the same guard.
                loaded = true
                // Scrub the plaintext token from settings.json now rather than
                // waiting on some unrelated future edit to trigger a save — the
                // in-memory `remote` above already has no token field to write
                // back, so this flush is what actually removes it from disk.
                // Only once migration actually succeeded (see above).
                if (legacyMigrated || repaired) flush()
            } else {
                // No settings.json at all - a genuinely fresh install. The
                // in-memory DEFAULTS the store already started with ARE the
                // correct "loaded" content, so saves may proceed immediately.
                // Its presets are already current, so the one-time resume
                // repair is marked done: a field cleared later stays cleared.
                retained[RESUME_REPAIR_KEY] = true
                loaded = true
            }
            // The OS may have switched scheme while DevDeck was closed; re-derive
            // before the first paint rather than flashing yesterday's theme.
            // Asked even with Match system off, so turning it on later starts
            // from the OS's answer and not the media query's (see osPrefersDark).
            await fetchOsScheme()
            if (get().appearance.matchSystem) {
                set((s) => ({ appearance: nextAppearance(s.appearance, {}, osPrefersDark()) }))
            }
            watchSystemScheme(() => get().syncSystemScheme())
            paintTheme(get().appearance)
            applyStyle(get().appearance.style)
            applyServer()
            // Not debounced: restored and auto-resumed Claude panes spawn right
            // after load, and main reads the listener's status at spawn - a
            // pane that beats a 300 ms timer starts without hooks.
            doApplyMcpServer()
            applyTriggers()
            applyProxy()
            settingsApplied = true
        },

        setTerminal: (patch) => {
            set((s) => ({ terminal: { ...s.terminal, ...patch } }))
            persist()
        },
        setEditor: (patch) => {
            set((s) => ({ editor: { ...s.editor, ...patch } }))
            persist()
        },
        setAgents: (agents) => {
            set({ agents })
            persist()
        },
        addRecommended: () => {
            // missingRecommended already returns copies.
            const missing = missingRecommended(get().agents)
            if (missing.length === 0) return 0
            set((s) => ({ agents: [...s.agents, ...missing] }))
            persist()
            return missing.length
        },
        setAgentIdleMs: (ms) => {
            set({ agentIdleMs: clampIdleMs(ms) })
            persist()
        },
        setSnippets: (snippets) => {
            set({ snippets })
            persist()
        },
        setPipelines: (pipelines) => {
            set({ pipelines })
            persist()
        },
        setTriggers: (triggers) => {
            set({ triggers })
            applyTriggers()
            persist()
        },
        setGitAccounts: (gitAccounts) => {
            set({ gitAccounts })
            persist()
        },
        setSshProfiles: (sshProfiles) => {
            set({ sshProfiles })
            persist()
        },
        agentById: (id) => get().agents.find((a) => a.id === id),
        setAppearance: (patch) => {
            // nextAppearance owns the rules: a hand-picked theme resets the
            // accent, a dark pick is remembered for Match system, and with
            // Match system on the OS decides light vs dark.
            set((s) => ({ appearance: nextAppearance(s.appearance, patch, osPrefersDark()) }))
            paintTheme(get().appearance)
            applyStyle(get().appearance.style)
            persist()
        },
        syncSystemScheme: () => {
            const prev = get().appearance
            if (!prev.matchSystem) return
            const next = nextAppearance(prev, {}, osPrefersDark())
            // An OS event that changes nothing (a second listener, a scheme
            // flip back before we ran) must not write settings.json.
            if (next.theme === prev.theme && next.accent === prev.accent) return
            set({ appearance: next })
            paintTheme(next)
            persist()
        },
        setRemote: (patch) => {
            // No token to mint here anymore: auth is per-device now, minted by
            // main (devices.ts) on enrolment, never held in settings.json.
            set((s) => ({ remote: { ...s.remote, ...patch } }))
            applyServer()
            persist()
        },
        restartServer: async () => {
            // Cancel any pending debounced apply so an explicit restart isn't
            // immediately followed - or preceded - by a stale queued one; then
            // run (and await) the real thing through the same path `applyServer`
            // uses, so `remoteBindError` only ever has one writer.
            if (applyServerTimer) {
                clearTimeout(applyServerTimer)
                applyServerTimer = null
            }
            await doApplyServer()
        },
        enableMcpServerNow: async () => {
            set((s) => ({
                mcpServer: {
                    ...s.mcpServer,
                    enabled: true,
                    hooksAsked: true,
                    token: s.mcpServer.token || generateToken()
                }
            }))
            persist()
            // An explicit start supersedes a pending debounced one, as with
            // the remote server's restart above.
            if (applyMcpTimer) {
                clearTimeout(applyMcpTimer)
                applyMcpTimer = null
            }
            set((s) => ({ listenerEpoch: s.listenerEpoch + 1 }))
            const { port, token } = get().mcpServer
            let error = "the listener did not start"
            try {
                const res = await window.api.mcpsrv.start({ port, token })
                if (res.running) return true
                if (res.error) error = res.error
            } catch {
                /* reported below */
            }
            // Said, not swallowed: the pane then starts un-hooked, which claims
            // nothing false, but the user turned something on and it is not on.
            toast(`Couldn't turn on DevDeck's local listener: ${error}`)
            return false
        },
        setMcpServer: (patch) => {
            set((s) => {
                const mcpServer = { ...s.mcpServer, ...patch }
                // Mint a bearer token the first time it's switched on, same as remote.
                if (mcpServer.enabled && !mcpServer.token) mcpServer.token = generateToken()
                return { mcpServer }
            })
            applyMcpServer()
            persist()
        },
        setProxy: (patch) => {
            set((s) => ({ proxy: { ...s.proxy, ...patch } }))
            applyProxy()
            persist()
        },
        setNotifications: (patch) => {
            set((s) => ({ notifications: { ...s.notifications, ...patch } }))
            persist()
        },
        setWorkspacePresets: (workspacePresets) => {
            set({ workspacePresets })
            persist()
        },
        logUsageStart: (id, agentId, projectId, cwd) => {
            set((s) => ({
                usageLog: [
                    ...s.usageLog.slice(-(USAGE_LOG_CAP - 1)),
                    { id, agentId, projectId, cwd, startedAt: Date.now() }
                ]
            }))
            persist()
        },
        logUsageEnd: (id) => {
            set((s) => ({
                usageLog: s.usageLog.map((e) =>
                    e.id === id && !e.endedAt ? { ...e, endedAt: Date.now() } : e
                )
            }))
            persist()
        },
        setProjectCommands: (projectId, commands) => {
            set((s) => {
                const next = { ...s.projectCommands }
                if (commands.length) next[projectId] = commands
                else delete next[projectId]
                return { projectCommands: next }
            })
            persist()
        },
        setRoutingRules: (routingRules) => {
            set({ routingRules })
            persist()
        },
        setDefaultAgentId: (defaultAgentId) => {
            set({ defaultAgentId })
            persist()
        },
        setModels: (models) => {
            set({ models: normalizeModels(models) })
            persist()
        },
        setIdeas: (patch) => {
            set({ ideas: normalizeIdeasSettings({ ...get().ideas, ...patch }) })
            persist()
        },
        resetAll: () => {
            // The one place a prune is honest: the user explicitly asked for
            // every setting to go. Keeping orphans here would mean "Reset all"
            // silently didn't, which is the same class of lie as pruning
            // silently did.
            retained = {}
            set({ ...DEFAULTS })
            paintTheme(DEFAULTS.appearance)
            applyStyle(DEFAULTS.appearance.style)
            applyServer()
            applyTriggers()
            applyProxy()
            persist()
        },

        openSettings: (section, focusId) =>
            set((st) => ({
                settingsOpen: true,
                settingsSection: section ?? null,
                settingsFocus: focusId ?? null,
                settingsRequest: st.settingsRequest + 1
            })),
        // A focus request outlives nothing: closed before it landed, it must
        // not fire the next time Settings opens on that section.
        closeSettings: () => set({ settingsOpen: false, settingsFocus: null }),

        resolveShell: (kind) => {
            const { shell, customShellPath } = get().terminal
            switch (kind ?? shell) {
                case "cmd":
                    return { file: "cmd.exe", args: [] }
                case "gitbash": {
                    // Its own field, never `customShellPath`: sharing one once
                    // launched whatever the custom box held with BASH's argv.
                    // Null when nothing is set and main found none - the pane
                    // says so instead of trying a path that is not there.
                    const file = gitBashFile(get().terminal.gitBashPath ?? "", get().detectedGitBash)
                    return file ? { file, args: ["-i", "-l"] } : null
                }
                case "wsl":
                    return { file: "wsl.exe", args: [] }
                case "custom":
                    return customShellPath.trim() ? { file: customShellPath, args: [] } : null
                default:
                    return { file: "powershell.exe", args: ["-NoLogo"] }
            }
        }
    }
})
