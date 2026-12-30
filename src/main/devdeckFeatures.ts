/**
 * What DevDeck already has, as data the Ideas pipeline reads and a test checks.
 *
 * Why this is structured and not prose: the report's proposers are told "this
 * is what exists", and a hand-written paragraph went stale in silence. It said
 * nothing of desktop toasts, Board auto-start, the Browser preview, pipelines
 * or worktrees, so the report proposed them back as new, and it miscounted the
 * themes. Each area now declares what it `covers` - a deck view, a command
 * palette group, a Settings section - and tests/devdeckFeatures.test.ts reads
 * those three lists out of the renderer source and fails when one exists in
 * code and in no area here (or an area names one that is gone). A new surface
 * therefore cannot ship without someone deciding what to say about it.
 *
 * That test covers surfaces, not behaviour: "Board auto-start" is described
 * here by hand under the Tasks view, and nothing but review notices if that
 * sentence goes wrong. Keep the sentences about behaviour few and checkable.
 */
export interface FeatureArea {
    /** Plain text shown to the proposers. No personal or client names. */
    text: string
    covers: {
        /** `MainView` members (store.ts). */
        views?: string[]
        /** Command palette result groups and command sections (CommandPalette.tsx). */
        palette?: string[]
        /** Settings section keys (SettingsModal.tsx). */
        settings?: string[]
    }
}

export const FEATURE_AREAS: FeatureArea[] = [
    {
        text: "Terminal panes backed by a real Windows pty. Sessions outlive panes: a pane can detach and re-attach, and a session only ends when explicitly killed. Several shells are supported, plus SSH hosts and per-project startup commands and environment.",
        covers: { views: ["terminal"], palette: ["New"], settings: ["terminal", "ssh"] }
    },
    {
        text: "Mission, an overview screen: agent sessions, uncommitted changes across projects, listening ports on the machine. The deck at the bottom switches Mission, Terminal, Browser, Editor and Tasks with Ctrl+1..5.",
        covers: { views: ["mission"] }
    },
    {
        text: "Browser preview: a dev-preview browser panel for the app being built, with a dev-server command, recent addresses, and comments pinned to the page that can be sent to an agent.",
        covers: { views: ["browser"] }
    },
    {
        text: "Editor: a Monaco code editor with file search, agent context files (CLAUDE.md / AGENTS.md / GEMINI.md) opened or created from starters, a git changes view and a pull-request view.",
        covers: { views: ["editor"], settings: ["editor", "git"] }
    },
    {
        text: "Task board per project (Todo, Doing, Review, Done; opened from More). A card can be handed to an agent, optionally in its own git worktree, with a per-project switch that auto-starts an agent when a card is moved into Doing. Cards show cost, and rules can route a card to a particular agent. Accepting an Ideas card puts it in Todo, which never starts anything.",
        covers: { views: ["tasks"] }
    },
    {
        text: "Agent pipelines: multi-step agent runs defined in Settings, started by hand or by a file-watch trigger, with a bar showing each step, whether the run needs the user, and what it cost.",
        covers: { palette: ["Pipelines"], settings: ["pipelines"] }
    },
    {
        text: "Git worktrees: spin an agent or shell up in a fresh worktree so parallel sessions on one repo do not collide, review its changes, remove it when done.",
        covers: {}
    },
    {
        text: "Agent attention: it shows which agent needs the user, and says whether that came from a hook the CLI sent or a guess from watching the terminal. It stays silent when it cannot tell. Attention can raise in-app toasts and, optionally, native Windows desktop notifications from the main process.",
        covers: { settings: ["notifications"] }
    },
    {
        text: "Command palette (Ctrl+K) searching live sessions, projects, commands and individual settings (opens Settings at the setting); prompt snippets; keyboard shortcuts sheet (F1).",
        covers: { palette: ["Sessions", "Projects", "Commands", "Settings", "Go to", "Actions", "Help"], settings: ["snippets", "shortcuts"] }
    },
    {
        text: "Agents: Claude Code, Codex and Gemini CLIs and custom presets, a default agent, a per-launch model choice from the models you use, the model each Claude session actually ran, skills and agent-definition discovery with a curated catalog, token and cost tracking per agent session, and an AI usage panel and activity log.",
        covers: { settings: ["agents"] }
    },
    {
        text: "MCP: per-project MCP server config, and DevDeck itself can act as an MCP server so an agent can read DevDeck's state.",
        covers: { settings: ["mcp"] }
    },
    {
        text: "An optional, off-by-default, token-guarded remote server so a paired phone can reach terminals, with an optional corporate proxy setting.",
        covers: { settings: ["remote", "proxy"] }
    },
    {
        text: "Appearance: three colour themes (Sumi, Washi, Slate) and two shape/depth styles (Wabi, Modern); one accent colour; state shown in form as well as colour. Interface zoom 80-150% (View menu, palette, Ctrl+= / Ctrl+- / Ctrl+0 outside the Terminal view, where those keys size the terminal's text).",
        covers: { palette: ["Layout", "Style", "Theme", "View"], settings: ["appearance"] }
    },
    {
        text: "An Ideas report (this feature): proposals for DevDeck itself, kept, saved for later or dismissed by the user. It runs only when the user presses Generate, unless they turn on automatic runs. About shows version and diagnostics.",
        covers: { settings: ["ideas", "about"] }
    }
]

export const DEVDECK_FEATURES_HEAD =
    "DevDeck is a Windows-only Electron desktop app: a terminal-first cockpit where a project is the unit of context. It drives Claude Code, Codex or Gemini CLIs across several projects at once.\nWhat it already has:"

export const DEVDECK_FEATURES_TAIL =
    "Not in DevDeck: a language server, a debugger, a packet analyzer, macOS or Linux support."

export function renderFeatures(areas: FeatureArea[] = FEATURE_AREAS): string {
    return [DEVDECK_FEATURES_HEAD, ...areas.map((a) => `- ${a.text}`), DEVDECK_FEATURES_TAIL].join("\n")
}
