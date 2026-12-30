/**
 * Settings' sections and the settings inside them, as data - so the modal's
 * nav and the command palette read one list and cannot drift apart.
 *
 * DESIGN.md forbids a second launcher, so Settings has no search box of its
 * own: a setting is found from Ctrl+K, which lists a row per section and a row
 * per setting below, and picking one opens Settings at that row.
 *
 * Every `id` here is the DOM id of the setting's control (or of its label, for
 * a row whose control is a group), exactly as SettingsModal renders it, and
 * every `label` is that row's on-screen label text. tests/settingsIndex.test.ts
 * reads the modal's source and fails if either drifts, and also fails if a new
 * labelled setting is added to the modal without being listed here or in
 * UNLISTED_SETTING_IDS - so the list cannot quietly rot.
 */

export type Section =
    | "appearance"
    | "terminal"
    | "editor"
    | "agents"
    | "ideas"
    | "snippets"
    | "pipelines"
    | "git"
    | "ssh"
    | "mcp"
    | "remote"
    | "proxy"
    | "notifications"
    | "shortcuts"
    | "about"

/**
 * The nav, in groups: fifteen sections in one flat list read as a wall. Order
 * within a group is the order a section is reached for; a group heading is
 * drawn wherever the group changes, so the array stays the one source.
 */
export type SectionGroup = "Workspace" | "Agents" | "Connections" | "App"
export const SECTIONS: { key: Section; label: string; group: SectionGroup }[] = [
    { key: "appearance", label: "Appearance", group: "Workspace" },
    { key: "terminal", label: "Terminal", group: "Workspace" },
    { key: "editor", label: "Editor", group: "Workspace" },
    { key: "snippets", label: "Snippets", group: "Workspace" },
    { key: "shortcuts", label: "Shortcuts", group: "Workspace" },
    { key: "agents", label: "Startup commands", group: "Agents" },
    { key: "ideas", label: "Ideas", group: "Agents" },
    { key: "pipelines", label: "Pipelines", group: "Agents" },
    { key: "git", label: "Git", group: "Connections" },
    { key: "ssh", label: "SSH", group: "Connections" },
    { key: "mcp", label: "MCP", group: "Connections" },
    { key: "remote", label: "Remote (Mobile)", group: "Connections" },
    { key: "proxy", label: "Proxy", group: "Connections" },
    { key: "notifications", label: "Notifications", group: "App" },
    { key: "about", label: "About", group: "App" }
]

export interface SettingEntry {
    /** The control's DOM id (or its label's, for a grouped control). */
    id: string
    section: Section
    /** The row's on-screen label, verbatim - checked against the modal's source. */
    label: string
    /**
     * The palette title, when the label alone does not say what it is out of
     * context ("Enable" -> "Enable remote access"). Defaults to the label.
     */
    title?: string
    /** Extra words it can be found by, which the row does not show. */
    keywords?: string
    /** Rendered only on Windows (the modal gates it on `windowsBuild`). */
    windowsOnly?: boolean
}

export const SETTINGS: SettingEntry[] = [
    { id: "appearance-match-system", section: "appearance", label: "Match system light / dark", keywords: "dark mode os scheme" },
    { id: "set-theme-label", section: "appearance", label: "Theme", keywords: "colour color dark light" },
    { id: "set-style-label", section: "appearance", label: "Style", keywords: "shape depth look" },
    { id: "set-accent-label", section: "appearance", label: "Accent color", keywords: "colour highlight" },

    { id: "set-default-shell", section: "terminal", label: "Default shell", keywords: "powershell cmd bash wsl" },
    { id: "git-bash-path", section: "terminal", label: "Git Bash path", windowsOnly: true },
    { id: "set-font-family", section: "terminal", label: "Font family", title: "Terminal font family", keywords: "typeface" },
    { id: "set-term-font-size", section: "terminal", label: "Font size", title: "Terminal font size", keywords: "text zoom" },
    { id: "set-scrollback-lines", section: "terminal", label: "Scrollback lines", title: "Terminal scrollback lines", keywords: "history buffer" },
    { id: "set-resume-agent-conversations-on-la", section: "terminal", label: "Resume agent conversations on launch", keywords: "restore startup" },
    { id: "set-keep-shell-output-between-runs", section: "terminal", label: "Keep shell output between runs", keywords: "scrollback restore" },
    { id: "set-ctrl-c-copies-selected-text", section: "terminal", label: "Ctrl+C copies selected text", keywords: "clipboard copy" },
    { id: "set-confirm-multi-line-paste", section: "terminal", label: "Confirm multi-line paste", keywords: "clipboard" },

    { id: "set-editor-font-size", section: "editor", label: "Font size", title: "Editor font size", keywords: "text zoom" },
    { id: "set-tab-size", section: "editor", label: "Tab size", title: "Editor tab size", keywords: "indent spaces" },
    { id: "set-word-wrap", section: "editor", label: "Word wrap", title: "Editor word wrap" },
    { id: "set-minimap", section: "editor", label: "Minimap", title: "Editor minimap" },

    { id: "set-quiet-after-ms", section: "agents", label: "Quiet after (ms)", title: "Agent quiet after (ms)", keywords: "idle done waiting" },
    { id: "set-default-agent", section: "agents", label: "Default agent", keywords: "routing" },

    { id: "ideas-enabled", section: "ideas", label: "Generate automatically", title: "Generate ideas automatically" },
    { id: "ideas-model", section: "ideas", label: "Model", title: "Ideas model" },
    { id: "ideas-conv", section: "ideas", label: "Include my agent conversations", title: "Ideas: include my agent conversations" },
    { id: "ideas-web", section: "ideas", label: "Include web research", title: "Ideas: include web research" },

    { id: "set-remote-enable", section: "remote", label: "Enable", title: "Enable remote access", keywords: "mobile phone" },
    { id: "remote-port", section: "remote", label: "Port", title: "Remote access port", keywords: "mobile phone" },
    { id: "set-https-self-signed", section: "remote", label: "HTTPS (self-signed)", title: "Remote HTTPS (self-signed)", keywords: "tls certificate" },

    { id: "set-proxy-enable", section: "proxy", label: "Enable", title: "Enable corporate proxy" },
    { id: "set-proxy-url", section: "proxy", label: "Proxy URL" },
    { id: "set-no-proxy-hosts", section: "proxy", label: "No-proxy hosts", keywords: "bypass" },
    { id: "set-extra-ca-cert", section: "proxy", label: "Extra CA cert", keywords: "certificate tls" },

    { id: "set-desktop-notification-loud", section: "notifications", label: "Desktop notification when an agent needs you" },
    { id: "set-sound-when-an-agent-needs-you-lo", section: "notifications", label: "Sound when an agent needs you", keywords: "audio" },
    { id: "set-sound-when-an-agent-finishes-is-", section: "notifications", label: "Sound when an agent finishes and is waiting", keywords: "audio" },
    { id: "set-desktop-notification-when-an-age", section: "notifications", label: "Desktop notification when an agent finishes while DevDeck isn't focused" }
]

/**
 * Labelled controls in the modal that are deliberately NOT in the palette,
 * each with why. The test requires every static label id to be in one list or
 * the other.
 */
export const UNLISTED_SETTING_IDS: Record<string, string> = {
    "set-shell-path": "only rendered when Default shell is Custom; a row that opens to nothing would lie",
    "mcp-port": "a field inside the DevDeck MCP server block, not a setting row; the MCP section row reaches it",
    "mcp-token": "read-only generated value, not a setting"
}

export function sectionLabel(key: Section): string {
    return SECTIONS.find((s) => s.key === key)?.label ?? key
}

export function settingById(id: string): SettingEntry | undefined {
    return SETTINGS.find((s) => s.id === id)
}

export function isSection(v: string): v is Section {
    return SECTIONS.some((s) => s.key === v)
}

/**
 * What the open Settings modal does about a pending palette focus request,
 * given the section it is showing. Pure, so the "Settings was already open on
 * another section" case is testable without a renderer:
 *
 * - `idle`: nothing pending.
 * - `switch`: the setting lives elsewhere - go there first. The modal's nav
 *   only sets local state, so the store's section may still name the one the
 *   modal opened on; the request itself says where the setting is.
 * - `focus`: on the right section - honour it (and clear it, one-shot).
 * - `drop`: an id the registry does not know - clear it, so it cannot fire
 *   later, unprompted, when some section happens to render.
 */
export type FocusStep = { kind: "idle" } | { kind: "switch"; section: Section } | { kind: "focus" } | { kind: "drop" }

export function settingFocusStep(focusId: string | null, section: Section): FocusStep {
    if (!focusId) return { kind: "idle" }
    const target = settingById(focusId)?.section
    if (!target) return { kind: "drop" }
    return target === section ? { kind: "focus" } : { kind: "switch", section: target }
}
