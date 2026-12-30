import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ipcMessage } from "../../../shared/ipcError"
import QRCode from "qrcode"
import {
    useSettings,
    missingRecommended,
    aiModeAgents,
    commitIdleMs,
    idleFieldValue,
    IDLE_MIN,
    SHELL_LABELS,
    type ShellKind,
    type GitAccount,
    type AgentPreset,
    type RunMode,
    type DeviceTtlDays,
    patchAgent
} from "../settings"
import { useStore } from "../store"
import { DiagnosticsNote, useCopyDiagnostics } from "./CopyDiagnostics"
import { THEMES, STYLES, ACCENT_PRESETS, ACCENT_PRESET_NAMES } from "../themes"
import { descParts, shortcutGroups } from "../shortcuts"
import { Keys } from "./Keys"
import { DECK_VIEWS } from "./ViewKeys"
import type { McpServer } from "../../../preload/index"
import { MCP_CATALOG, addServer } from "../mcpCatalog"
import { hookHealth } from "../declaredSignal"
import { type Pipeline, type PipelineStep, type PipelineTrigger, type BranchTarget, isRunnable, moveItem, stepAgentProblem, defaultStepAgentId } from "../pipeline"
import { type RoutingRule, type RuleKind } from "../routing"

/** Encode/decode a BranchTarget for a <select> value. "" = use the default. */
function encodeTarget(t?: BranchTarget): string {
    if (!t) return ""
    if (t === "next" || t === "stop") return t
    return "goto:" + t.goto
}
function decodeTarget(v: string): BranchTarget | undefined {
    if (v === "next" || v === "stop") return v
    if (v.startsWith("goto:")) return { goto: v.slice(5) }
    return undefined
}
import { type GateMode, type StepGate, DEFAULT_GATE } from "../gate"
import { bindOptionsFor, deriveRemoteBindView, remotePairingView } from "../remoteBindView"
import { maskToken, maskTokenInUrl } from "../tokenMask"
import { DEVDECK_TOKEN_ENV } from "../../../shared/mcpEnv"
import { useProbe } from "../useProbe"
import { rowMark, pathUnreadable, isBlankCommand } from "../probeView"
import { Modal } from "./Modal"
import { IdeasSettingsSection } from "./IdeasSettingsSection"
import { Icon } from "./Icon"
import { scrollbackKeeper } from "../scrollbackRuntime"
import { BoundedNumber, GitBashPathRow } from "./TerminalSettingsFields"
import { PortField } from "./PortField"
import { FONT_SIZE_MAX, FONT_SIZE_MIN, SCROLLBACK_MAX, SCROLLBACK_MIN, scrollbackMbPerPane } from "../termSettings"
import { ModelsYouUse, PresetModelFields, PresetKeyRow, useStoredKeys } from "./AgentModelSettings"

const THEME_LIST = Object.values(THEMES)
const STYLE_LIST = Object.values(STYLES)
import type { ServerStatus, UpdateStatus, BindMode, RemoteDevice, TunnelStatus } from "../../../preload/index"
import { SECTIONS, isSection, settingFocusStep, type Section } from "../settingsIndex"
import { FontFamilyNote } from "./FontFamilyNote"
import { focusSettingRow } from "./settingTarget"
import { confirm } from "../confirm"
import { focusRoving, listKey, radioKey } from "../roving"
import { ctrlZReachesUndo, removeFromStore, removeStepWithUndo, removeWithUndo, removedLabel, scopedUpdate } from "../listUndo"
import { runLatestUndo, useToasts } from "../toast"

/**
 * DevDeck's own MCP server. The inverse of the "→ Agent" buttons elsewhere in the
 * app: instead of pushing a query result into the prompt, the agent pulls what it
 * needs — so it reads the live database rather than a table you pasted earlier.
 */
function DevdeckMcpBlock(): JSX.Element {
    const project = useStore((s) => s.activeProject())
    const mcpServer = useSettings((s) => s.mcpServer)
    const setMcpServer = useSettings((s) => s.setMcpServer)
    const [status, setStatus] = useState<{ running: boolean; port: number | null }>({
        running: false,
        port: null
    })
    const [err, setErr] = useState("")
    const [note, setNote] = useState("")

    const refresh = (): void => {
        window.api.mcpsrv.status().then(setStatus).catch(() => void 0)
    }
    useEffect(() => {
        refresh()
        const iv = setInterval(refresh, 4000)
        return () => clearInterval(iv)
    }, [])

    const toggle = async (enabled: boolean): Promise<void> => {
        setErr("")
        if (enabled) {
            // ONE start, awaited. This used to call setMcpServer (which fires a
            // start) and then await a second start; the two raced for the port
            // and could leave a server listening that answered 503 to
            // everything (round 4 review I2). Main now serialises them too.
            const running = await useSettings.getState().enableMcpServerNow()
            const st = await window.api.mcpsrv.status()
            if (!running) setErr("Could not start the listener.")
            setStatus({ running: st.running, port: st.port })
        } else {
            setMcpServer({ enabled })
            setStatus(await window.api.mcpsrv.stop())
        }
    }

    const registerHere = async (): Promise<void> => {
        if (!project) return
        const s = useSettings.getState().mcpServer
        await window.api.mcpsrv.register(project.path, s.port)
        setNote(
            `Added to ${project.name}/.mcp.json — start a new agent session to pick it up.`
        )
        setTimeout(() => setNote(""), 5000)
    }
    // Removing gave no feedback at all; it now answers like Add does.
    const unregisterHere = async (): Promise<void> => {
        if (!project) return
        setErr("")
        try {
            await window.api.mcpsrv.unregister(project.path)
            setNote(`Removed from ${project.name}/.mcp.json.`)
            setTimeout(() => setNote(""), 5000)
        } catch (e) {
            setErr(`Couldn't remove it from ${project.name}/.mcp.json: ${ipcMessage(e, "no reason given")}`)
        }
    }
    // Why Add is off, or null when it is on. The token is minted the first time
    // the server is switched on, and the entry cannot be written without one.
    const addReason: string | null = !project
        ? "Select a project first"
        : !mcpServer.token
          ? "Turn the server on first - it has no token yet."
          : null

    return (
        <div className="settings-block">
            <div className="settings-block-head">
                {/* The label names the setting; its state is a separate line.
                    A label that WAS the state ("Off") left the box unnamed. */}
                <label className="switch-row">
                    <input
                        type="checkbox"
                        checked={mcpServer.enabled}
                        onChange={(e) => void toggle(e.target.checked)}
                    />
                    <span>Serve to agents</span>
                </label>
                <span className="muted small" aria-live="polite">
                    {status.running ? `Running on 127.0.0.1:${status.port}` : "Off"}
                </span>
            </div>
            <p className="muted small">
                Lets your agent CLI read what DevDeck can see, instead of asking you to copy it out.
                Exposes <code>devdeck_projects</code> — which project a path belongs to — and{" "}
                <code>devdeck_console_logs</code>, the console messages, failed requests and uncaught
                exceptions from the Browser panel, so an agent can diagnose a page without you
                pasting DevTools output.
            </p>
            <p className="muted small mcp-safety">
                Read-only: nothing here writes to a terminal, a file or the network. Bound to
                127.0.0.1 and guarded by a bearer token, so nothing off this machine can reach it.
                The token is <em>not</em> written into <code>.mcp.json</code> — that file references{" "}
                <code>${"{"}
                {DEVDECK_TOKEN_ENV}
                {"}"}</code>, which DevDeck sets in the agent sessions it starts, so the file stays
                safe to commit.
            </p>
            <p className="muted small">
                While it is on, Claude panes DevDeck starts report when they are working, waiting on
                you, or done, through hooks in a file in DevDeck&apos;s own data folder that is passed
                to <code>claude</code> at launch. Your Claude settings and your projects are not
                touched. A pane started while this was off keeps DevDeck&apos;s guess until it is
                restarted.
            </p>
            <div className="form-grid">
                <label htmlFor="mcp-port">Port</label>
                <PortField id="mcp-port" value={mcpServer.port} onCommit={(port) => setMcpServer({ port })} />
                <label htmlFor="mcp-token">Token</label>
                <div className="row-inline">
                    <input id="mcp-token" value={mcpServer.token} readOnly placeholder="generated when enabled" />
                    <button onClick={() => setMcpServer({ token: "" })} data-tip="Generate a new token">
                        Rotate
                    </button>
                </div>
            </div>
            <div className="row-inline">
                {/* A ghost, not the accent fill: "Save .mcp.json" below is this
                    section's act. aria-disabled, not disabled, so the reason it is
                    off can still be hovered and read (DESIGN.md, Disabled controls). */}
                <button
                    aria-disabled={!addReason ? undefined : true}
                    onClick={() => {
                        if (!addReason) void registerHere()
                    }}
                    data-tip={addReason ?? `Write the devdeck entry into ${project?.name}/.mcp.json`}
                >
                    Add to this project
                </button>
                {project && (
                    <button onClick={() => void unregisterHere()}>Remove from project</button>
                )}
            </div>
            {err && <p className="small err-text">{err}</p>}
            {note && <p className="small ok-text">{note}</p>}
            <HookHealth running={status.running} />
        </div>
    )
}

/**
 * Whether agent hooks are reaching DevDeck - the consumer `unmatchedHooks` did
 * not have.
 *
 * THE FAILURE THIS EXISTS TO KILL. A hook wired wrong and a hook never wired
 * produce the same nothing: no status changes, no row, no complaint. The user
 * who edited a settings file and got it subtly wrong cannot tell themselves
 * apart from the user who never edited one. That is the shape of the
 * notification toggle that lied for months, and the fix is the same - the
 * surface must always say which of the three states it is in, and zero must
 * never read as health.
 *
 * Three states, and none of them is silence:
 *  - the server is off, so no hook can arrive at all;
 *  - it is on and N sessions are reporting their own state;
 *  - it is on and none is - stated in the PRESENT TENSE, with the guidance
 *    beside it, because DevDeck genuinely cannot tell a hook that is wired and
 *    idle from one that was never wired and must not claim either.
 *
 * A non-zero unmatched count is ADDITIVE rather than a fourth state: one agent
 * can be wired correctly while another was started outside DevDeck, and two
 * independent sentences cannot contradict each other.
 *
 * The unmatched case is a `.notice-bar` because it is a condition that outlives
 * a toast (DESIGN.md): a left stripe and a glyph carry it in FORM, the accent is
 * spent only on the action, and there is no warning colour in this system to
 * reach for. Its action is real - the activity feed already names the folder
 * every unmatched hook reported, which is the fact that fixes the config.
 */
function HookHealth({ running }: { running: boolean }): JSX.Element {
    const closeSettings = useSettings((s) => s.closeSettings)
    const setActivityOpen = useStore((s) => s.setActivityOpen)
    const unmatched = useStore((s) => s.unmatchedHooks)
    // A stable slice; the count is derived OUTSIDE the selector, or the
    // component blanks on every render (the zustand trap in keyStatus.ts).
    const declared = useStore((s) => s.declared)
    const health = hookHealth({
        running,
        reporting: Object.keys(declared).length,
        unmatched
    })
    return (
        <div className="hook-health">
            <div className="section-label">AGENT HOOKS</div>
            {/* THE NOTICE COMES FIRST, above the explanation it is an exception
                to. It sat last, and at a 1256px window the diagnosis was below
                the fold: three hooks had arrived that DevDeck could not match to
                a session, and the visible block still read only "No session is
                reporting its own state right now" (2026-09-12 verification, §4).
                This block exists to be opened when hooks are NOT working, so the
                one sentence naming a fault has to be the one a user reaches
                without scrolling. The ordering rule is general - a condition
                outranks the prose that explains the feature - and it costs the
                prose nothing: the two sentences are additive, not alternatives,
                so neither reads as a correction of the other whichever is on
                top. */}
            {health.unmatched && (
                <div className="notice-bar" role="status">
                    <Icon name="flag" size={14} />
                    <span className="notice-bar-text">{health.unmatched}</span>
                    <button
                        type="button"
                        className="notice-bar-action"
                        onClick={() => {
                            closeSettings()
                            setActivityOpen(true)
                        }}
                    >
                        Open activity feed
                    </button>
                </div>
            )}
            <p className="muted small">
                {health.line} An agent CLI can post to <code>/hook</code> on this server to state
                that it is blocked on you, instead of DevDeck working it out from the terminal. A
                session that does say so is marked in words on its Mission tile and in Overview.
            </p>
            {health.hint && <p className="muted small">{health.hint}</p>}
        </div>
    )
}

function McpSection(): JSX.Element {
    const project = useStore((s) => s.activeProject())
    const [servers, setServers] = useState<McpServer[]>([])
    const [saved, setSaved] = useState(false)
    const path = project?.path

    useEffect(() => {
        if (path) window.api.mcp.list(path).then(setServers).catch(() => setServers([]))
        else setServers([])
    }, [path])

    const update = (i: number, patch: Partial<McpServer>): void =>
        setServers(servers.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))
    // Undo restores the row; the removal reaches disk only on Save, as before.
    // The list is this component's state for one project's path, so its Undo
    // holds only while that list is on screen: switching project or section
    // takes the toast away, and an Undo that races the switch refuses in words
    // rather than restoring a server into another project's list.
    const pathNow = useRef(path)
    pathNow.current = path
    const undoIds = useRef<string[]>([])
    useEffect(
        () => () => {
            for (const id of undoIds.current) useToasts.getState().dismiss(id)
            undoIds.current = []
        },
        [path]
    )
    const remove = (i: number): void => {
        const id = removeWithUndo(
            servers,
            scopedUpdate(() => pathNow.current, setServers),
            i,
            removedLabel("MCP server", servers[i]?.name),
            "the MCP list it came from is no longer open"
        )
        if (id) undoIds.current.push(id)
    }
    const add = (): void => setServers([...servers, { name: "", command: "npx", args: [], env: {} }])
    const save = async (): Promise<void> => {
        if (!path) return
        await window.api.mcp.save(path, servers)
        setSaved(true)
        setTimeout(() => setSaved(false), 1500)
    }

    if (!project) {
        return (
            <div className="settings-section">
                {/* The DevDeck server itself isn't per-project, so it stays reachable
                    here even with nothing selected — only registering it needs a project.
                    Its own heading: under "MCP servers · {project}" it read as per-project. */}
                <h3>DevDeck MCP server</h3>
                <DevdeckMcpBlock />
                <h3>MCP servers</h3>
                <p className="muted">Select a project first - MCP servers are per-project.</p>
            </div>
        )
    }

    return (
        <div className="settings-section">
            <h3>DevDeck MCP server</h3>
            <DevdeckMcpBlock />
            <h3>MCP servers · {project.name}</h3>
            {servers.map((s, i) => (
                <div key={i} className="git-account">
                    <div className="git-account-head">
                        <input
                            aria-label="MCP server name"
                            className="git-label"
                            value={s.name}
                            placeholder="server-name"
                            onChange={(e) => update(i, { name: e.target.value })}
                        />
                        <button className="row-remove" aria-label={`Remove ${s.name || "server"}`} data-tip="Remove" onClick={() => remove(i)}>
                            ×
                        </button>
                    </div>
                    <div className="form-grid">
                        <label htmlFor={`mcpsrv-${i}-command`}>Command</label>
                        <input id={`mcpsrv-${i}-command`} value={s.command} onChange={(e) => update(i, { command: e.target.value })} />
                        <label htmlFor={`mcpsrv-${i}-args`}>Args</label>
                        <input
                            id={`mcpsrv-${i}-args`}
                            value={s.args.join(" ")}
                            placeholder="-y @modelcontextprotocol/server-filesystem"
                            onChange={(e) =>
                                update(i, { args: e.target.value.split(/\s+/).filter(Boolean) })
                            }
                        />
                        <label htmlFor={`mcpsrv-${i}-env`}>Env</label>
                        <input
                            id={`mcpsrv-${i}-env`}
                            value={Object.entries(s.env).map(([k, v]) => `${k}=${v}`).join(" ")}
                            placeholder="KEY=value KEY2=value2"
                            onChange={(e) => {
                                const env: Record<string, string> = {}
                                for (const pair of e.target.value.split(/\s+/).filter(Boolean)) {
                                    const eq = pair.indexOf("=")
                                    if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
                                }
                                update(i, { env })
                            }}
                        />
                    </div>
                </div>
            ))}
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button onClick={add}>+ Add server</button>
                <span style={{ flex: 1 }} />
                <button className="accent" onClick={save}>
                    {saved ? "Saved ✓" : "Save .mcp.json"}
                </button>
            </div>
            <div className="mcp-catalog">
                <div className="section-label mcp-catalog-title">Add from catalog</div>
                {MCP_CATALOG.map((entry) => {
                    const added = servers.some((s) => s.name === entry.name)
                    return (
                        <div key={entry.id} className="mcp-cat-row">
                            <span className="mcp-cat-name">{entry.name}</span>
                            <span className="mcp-cat-desc muted small">{entry.description}</span>
                            <button
                                className="mcp-cat-add"
                                disabled={added}
                                onClick={() => setServers(addServer(servers, entry))}
                            >
                                {added ? "Added" : "Add"}
                            </button>
                        </div>
                    )
                })}
            </div>
            <p className="settings-hint">
                Writes <code>{project.name}/.mcp.json</code> - the standard project MCP config read
                by Claude Code (and other agents). Args/env are space-separated.
            </p>
        </div>
    )
}

function SshSection(): JSX.Element {
    const profiles = useSettings((s) => s.sshProfiles)
    const setSshProfiles = useSettings((s) => s.setSshProfiles)

    const update = (i: number, patch: Record<string, string>): void =>
        setSshProfiles(profiles.map((p, idx) => (idx === i ? { ...p, ...patch } : p)))
    const remove = (i: number): void =>
        removeFromStore(() => useSettings.getState().sshProfiles, setSshProfiles, i, removedLabel("SSH host", profiles[i]?.label))
    const add = (): void =>
        setSshProfiles([
            ...profiles,
            { id: crypto.randomUUID(), label: "New host", host: "", user: "", port: "22", args: "" }
        ])

    return (
        <div className="settings-section">
            <h3>SSH hosts</h3>
            {profiles.map((p, i) => (
                <div key={p.id} className="git-account">
                    <div className="git-account-head">
                        <input
                            aria-label="SSH host label"
                            className="git-label"
                            value={p.label}
                            placeholder="my-vps"
                            onChange={(e) => update(i, { label: e.target.value })}
                        />
                        <button className="row-remove" aria-label={`Remove ${p.label || "profile"}`} data-tip="Remove" onClick={() => remove(i)}>
                            ×
                        </button>
                    </div>
                    <div className="form-grid">
                        <label htmlFor={`ssh-${i}-user`}>User</label>
                        <input id={`ssh-${i}-user`} value={p.user} onChange={(e) => update(i, { user: e.target.value })} />
                        <label htmlFor={`ssh-${i}-host`}>Host</label>
                        <input id={`ssh-${i}-host`} value={p.host} onChange={(e) => update(i, { host: e.target.value })} />
                        <label htmlFor={`ssh-${i}-port`}>Port</label>
                        <input id={`ssh-${i}-port`} value={p.port} onChange={(e) => update(i, { port: e.target.value })} />
                        <label htmlFor={`ssh-${i}-extra-args`}>Extra args</label>
                        <input
                            id={`ssh-${i}-extra-args`}
                            value={p.args}
                            placeholder="-i ~/.ssh/id_vps"
                            onChange={(e) => update(i, { args: e.target.value })}
                        />
                    </div>
                </div>
            ))}
            <button onClick={add} style={{ marginTop: 8 }}>
                + Add host
            </button>
            <p className="settings-hint">
                Launch an SSH session from the terminal's <b>▾</b> menu - it opens a shell running
                the <code>ssh</code> command for the host.
            </p>
        </div>
    )
}

function GitSection(): JSX.Element {
    const accounts = useSettings((s) => s.gitAccounts)
    const setGitAccounts = useSettings((s) => s.setGitAccounts)
    const [pats, setPats] = useState<Record<string, boolean>>({})
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const [msg, setMsg] = useState<Record<string, string>>({})

    const refreshPats = (): void => {
        window.api.git.patStatus().then(setPats)
    }
    useEffect(refreshPats, [])

    const update = (i: number, patch: Partial<GitAccount>): void =>
        setGitAccounts(accounts.map((a, idx) => (idx === i ? { ...a, ...patch } : a)))
    const remove = async (i: number): Promise<void> => {
        // Asked first, not undone after: clearing the stored token cannot be
        // taken back, so an Undo would restore an account without its PAT.
        const acct = accounts[i]
        const ok = await confirm({
            title: `Remove ${acct.label || acct.username || "this account"}?`,
            message: "Its stored access token is deleted from this machine. You would have to paste it again.",
            confirmLabel: "Remove",
            danger: true
        })
        if (!ok) return
        // Awaited and read: removing the row while the token survives on disk is
        // the account looking deleted and its credential still being there.
        const id = acct.id
        const gone = await window.api.git.clearPat(id)
        if (!gone) {
            flash(id, "✗ could not clear its token - the account was kept")
            return
        }
        setGitAccounts(useSettings.getState().gitAccounts.filter((a) => a.id !== id))
    }
    const add = (): void =>
        setGitAccounts([
            ...accounts,
            {
                id: crypto.randomUUID(),
                label: "New account",
                name: "",
                email: "",
                sshCommand: "",
                host: "github.com",
                username: ""
            }
        ])

    const flash = (id: string, text: string): void => {
        setMsg((m) => ({ ...m, [id]: text }))
        setTimeout(() => setMsg((m) => ({ ...m, [id]: "" })), 4000)
    }
    const saveToken = async (id: string): Promise<void> => {
        await window.api.git.setPat(id, (drafts[id] ?? "").trim())
        setDrafts((d) => ({ ...d, [id]: "" }))
        refreshPats()
        flash(id, "token saved")
    }
    const clearToken = async (id: string): Promise<void> => {
        // The store refuses to write when it could not be read, precisely so it
        // never destroys tokens - and that refusal used to be invisible here:
        // "token cleared" while the encrypted PAT was still on disk.
        const gone = await window.api.git.clearPat(id)
        refreshPats()
        flash(id, gone ? "token cleared" : "✗ could not clear - the token is still stored")
    }
    const cache = async (a: GitAccount): Promise<void> => {
        const r = await window.api.git.cacheCredential(a.id, a.host ?? "github.com", a.username ?? "")
        flash(a.id, r.ok ? "✓ cached for HTTPS push" : `✗ ${r.error ?? "failed"}`)
    }
    const verify = async (id: string): Promise<void> => {
        flash(id, "verifying…")
        const r = await window.api.git.verifyPat(id)
        flash(id, r.ok ? `✓ valid${r.login ? " · " + r.login : ""}` : `✗ ${r.error ?? "invalid"}`)
    }

    return (
        <div className="settings-section">
            <h3>Git accounts</h3>
            {accounts.map((a, i) => (
                <div key={a.id} className="git-account">
                    <div className="git-account-head">
                        <input
                            aria-label="Git account label"
                            className="git-label"
                            value={a.label}
                            placeholder="Work / Personal…"
                            onChange={(e) => update(i, { label: e.target.value })}
                        />
                        <button className="row-remove" aria-label={`Remove ${a.label || a.username || "account"}`} data-tip="Remove" onClick={() => remove(i)}>
                            ×
                        </button>
                    </div>
                    <div className="form-grid">
                        <label htmlFor={`gitacct-${i}-user-name`}>user.name</label>
                        <input id={`gitacct-${i}-user-name`} value={a.name} onChange={(e) => update(i, { name: e.target.value })} />
                        <label htmlFor={`gitacct-${i}-user-email`}>user.email</label>
                        <input id={`gitacct-${i}-user-email`} value={a.email} onChange={(e) => update(i, { email: e.target.value })} />
                        <label htmlFor={`gitacct-${i}-ssh-command`}>SSH command</label>
                        <input
                            id={`gitacct-${i}-ssh-command`}
                            value={a.sshCommand}
                            placeholder={'ssh -i ~/.ssh/id_work -o IdentitiesOnly=yes'}
                            onChange={(e) => update(i, { sshCommand: e.target.value })}
                        />
                        <label htmlFor={`gitacct-${i}-https-host`}>HTTPS host</label>
                        <input
                            id={`gitacct-${i}-https-host`}
                            value={a.host ?? ""}
                            placeholder="github.com"
                            onChange={(e) => update(i, { host: e.target.value })}
                        />
                        <label htmlFor={`gitacct-${i}-https-user`}>HTTPS user</label>
                        <input
                            id={`gitacct-${i}-https-user`}
                            value={a.username ?? ""}
                            placeholder="x-access-token (GitHub ignores it)"
                            onChange={(e) => update(i, { username: e.target.value })}
                        />
                        <label htmlFor={`gitacct-${i}-token`}>Token (PAT)</label>
                        <div className="accent-controls">
                            <input
                                id={`gitacct-${i}-token`}
                                type="password"
                                autoComplete="off"
                                value={drafts[a.id] ?? ""}
                                placeholder={pats[a.id] ? "•••••••• (stored)" : "paste a PAT"}
                                onChange={(e) =>
                                    setDrafts((d) => ({ ...d, [a.id]: e.target.value }))
                                }
                            />
                            <button onClick={() => saveToken(a.id)} disabled={!(drafts[a.id] ?? "").trim()}>
                                Save
                            </button>
                            {pats[a.id] && (
                                <button onClick={() => clearToken(a.id)} data-tip="Remove stored token">
                                    Clear
                                </button>
                            )}
                        </div>
                    </div>
                    {pats[a.id] && (
                        <div className="git-pat-actions">
                            <button onClick={() => cache(a)} data-tip="Store in Git's credential manager for HTTPS push">
                                Cache for HTTPS push
                            </button>
                            <button onClick={() => verify(a.id)} data-tip="Check the token against GitHub">
                                Verify (GitHub)
                            </button>
                            {msg[a.id] && <span className="git-pat-msg">{msg[a.id]}</span>}
                        </div>
                    )}
                    {!pats[a.id] && msg[a.id] && <div className="git-pat-msg standalone">{msg[a.id]}</div>}
                </div>
            ))}
            <button onClick={add} style={{ marginTop: 8 }}>
                + Add account
            </button>
            <p className="settings-hint">
                Apply an account to the active project from the <b>deck</b> (the person icon
                beside the branch, bottom right) - it writes the repo's local <code>git config</code>{" "}
                (name, email, optional <code>core.sshCommand</code>). The <b>PAT is encrypted at
                rest</b> (DPAPI) and never stored in <code>settings.json</code>; <b>Cache for HTTPS
                push</b> hands it to Git's credential manager so <code>git push</code> over HTTPS
                just works.
            </p>
        </div>
    )
}

function SnippetsSection(): JSX.Element {
    const snippets = useSettings((s) => s.snippets)
    const setSnippets = useSettings((s) => s.setSnippets)

    const update = (i: number, patch: Record<string, string>): void =>
        setSnippets(snippets.map((sn, idx) => (idx === i ? { ...sn, ...patch } : sn)))
    const remove = (i: number): void =>
        removeFromStore(() => useSettings.getState().snippets, setSnippets, i, removedLabel("snippet", snippets[i]?.name))
    const add = (): void =>
        setSnippets([...snippets, { id: crypto.randomUUID(), name: "new", body: "" }])

    return (
        <div className="settings-section">
            <h3>Prompt snippets</h3>
            {snippets.map((sn, i) => (
                <div key={sn.id} className="snippet-row">
                    <div className="snippet-head">
                        <span className="snippet-slash">/</span>
                        <input
                            aria-label="Snippet name"
                            className="snippet-name"
                            value={sn.name}
                            onChange={(e) =>
                                update(i, { name: e.target.value.replace(/\s+/g, "-") })
                            }
                        />
                        <button className="row-remove" aria-label={`Remove ${sn.name || "snippet"}`} data-tip="Remove" onClick={() => remove(i)}>
                            ×
                        </button>
                    </div>
                    <textarea
                        aria-label="Snippet text"
                        className="snippet-body"
                        value={sn.body}
                        placeholder="The text inserted when you type /name"
                        onChange={(e) => update(i, { body: e.target.value })}
                    />
                </div>
            ))}
            <button onClick={add} style={{ marginTop: 8 }}>
                + Add snippet
            </button>
            <p className="settings-hint">
                Type <code>/name</code> in the prompt composer to insert a snippet's text -
                reusable prompts for reviews, commits, explanations, etc.
            </p>
        </div>
    )
}

const GATE_MODE_LABEL: Record<GateMode, string> = {
    none: "No gate",
    contains: "Output contains",
    absent: "Output does NOT contain",
    regex: "Output matches /regex/",
    // Ground truth: the machine decides, not the agent's prose.
    command: "Command succeeds (exit 0)",
    commandFails: "Command fails (non-zero exit)"
}

function gatePlaceholder(mode: GateMode): string {
    if (mode === "command") return "e.g. npm test"
    if (mode === "commandFails") return "e.g. git diff --quiet   (fails when there are changes)"
    if (mode === "regex") return "e.g. \\b0 errors?\\b"
    return "e.g. All tests passed"
}

function GateEditor({
    gate,
    onChange
}: {
    gate?: StepGate
    onChange: (gate: StepGate) => void
}): JSX.Element {
    const g = gate ?? DEFAULT_GATE
    const patch = (p: Partial<StepGate>): void => onChange({ ...g, ...p })
    return (
        <div className="pipe-gate">
            <span className="pipe-gate-label">Gate</span>
            <select
                aria-label="Gate type"
                className="pipe-gate-mode"
                value={g.mode}
                onChange={(e) => patch({ mode: e.target.value as GateMode })}
            >
                {(Object.keys(GATE_MODE_LABEL) as GateMode[]).map((m) => (
                    <option key={m} value={m}>
                        {GATE_MODE_LABEL[m]}
                    </option>
                ))}
            </select>
            {g.mode !== "none" && (
                <>
                    <input
                        aria-label="Gate pattern"
                        className={
                            "pipe-gate-pattern" +
                            (g.mode === "command" || g.mode === "commandFails" ? " mono" : "")
                        }
                        value={g.pattern}
                        placeholder={gatePlaceholder(g.mode)}
                        data-tip={
                            g.mode === "command" || g.mode === "commandFails"
                                ? "Runs in the active project directory; its exit code decides the gate"
                                : undefined
                        }
                        onChange={(e) => patch({ pattern: e.target.value })}
                    />
                    <label className="pipe-gate-retries" data-tip="Extra attempts if the gate fails">
                        retries
                        <input
                            type="number"
                            min={0}
                            max={10}
                            value={g.retries}
                            onChange={(e) => patch({ retries: Math.max(0, Number(e.target.value) || 0) })}
                        />
                    </label>
                    <select
                        aria-label="When the gate fails"
                        className="pipe-gate-onfail"
                        value={g.onFail}
                        onChange={(e) => patch({ onFail: e.target.value as StepGate["onFail"] })}
                        data-tip="What to do if the gate ultimately fails"
                    >
                        <option value="stop">then stop</option>
                        <option value="continue">then continue</option>
                    </select>
                </>
            )}
        </div>
    )
}

function TriggersEditor({ pipelines }: { pipelines: Pipeline[] }): JSX.Element {
    const triggers = useSettings((s) => s.triggers)
    const setTriggers = useSettings((s) => s.setTriggers)
    const projects = useStore((s) => s.projects)

    const update = (i: number, patch: Partial<PipelineTrigger>): void =>
        setTriggers(triggers.map((t, idx) => (idx === i ? { ...t, ...patch } : t)))
    const remove = (i: number): void =>
        removeFromStore(() => useSettings.getState().triggers, setTriggers, i, "trigger")
    const add = (): void =>
        setTriggers([
            ...triggers,
            {
                id: crypto.randomUUID(),
                enabled: false,
                pipelineId: pipelines[0]?.id ?? "",
                projectPath: projects[0]?.path ?? "",
                glob: "",
                debounceMs: 1500
            }
        ])

    return (
        <div className="triggers-block">
            <h3 style={{ marginTop: 22 }}>File triggers</h3>
            <p className="settings-hint" style={{ marginTop: 0 }}>
                Auto-run a pipeline when files matching a glob change in a project. Triggers are
                <b> off by default</b> - enable one only when you want hands-free runs. A run won't
                start while another is already in progress.
            </p>
            {triggers.length === 0 && (
                <p className="muted small">No triggers yet.</p>
            )}
            {triggers.map((t, i) => (
                <div key={t.id} className={"trigger-row" + (t.enabled ? " on" : "")}>
                    <label className="trigger-enable" data-tip="Enable this trigger">
                        <input
                            aria-label="Enable this trigger"
                            type="checkbox"
                            checked={t.enabled}
                            onChange={(e) => update(i, { enabled: e.target.checked })}
                        />
                    </label>
                    <select
                        aria-label="Trigger project"
                        className="trigger-project"
                        value={t.projectPath}
                        onChange={(e) => update(i, { projectPath: e.target.value })}
                    >
                        {projects.map((p) => (
                            <option key={p.id} value={p.path}>
                                {p.name}
                            </option>
                        ))}
                    </select>
                    <input
                        aria-label="Files to watch (glob)"
                        className="trigger-glob"
                        value={t.glob}
                        placeholder="glob, e.g. src/**/*.cs (blank = any)"
                        onChange={(e) => update(i, { glob: e.target.value })}
                    />
                    <span className="trigger-arrow">→</span>
                    <select
                        aria-label="Pipeline to run"
                        className="trigger-pipeline"
                        value={t.pipelineId}
                        onChange={(e) => update(i, { pipelineId: e.target.value })}
                    >
                        {pipelines.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.name}
                            </option>
                        ))}
                    </select>
                    <label className="trigger-debounce" data-tip="Quiet period after the last change before firing">
                        <input
                            aria-label="Quiet period (ms)"
                            type="number"
                            min={200}
                            step={100}
                            value={t.debounceMs}
                            onChange={(e) => update(i, { debounceMs: Math.max(200, Number(e.target.value) || 200) })}
                        />
                        ms
                    </label>
                    <button className="row-remove" aria-label="Remove" data-tip="Remove" onClick={() => remove(i)}>
                        ×
                    </button>
                </div>
            ))}
            <button
                className="btn-min"
                style={{ marginTop: 6 }}
                onClick={add}
                disabled={pipelines.length === 0 || projects.length === 0}
            >
                + Add trigger
            </button>
        </div>
    )
}

function PipelinesSection(): JSX.Element {
    const pipelines = useSettings((s) => s.pipelines)
    const setPipelines = useSettings((s) => s.setPipelines)
    const agents = useSettings((s) => s.agents)
    const runPipeline = useStore((s) => s.runPipeline)
    const closeSettings = useSettings((s) => s.closeSettings)

    const updatePipe = (pi: number, patch: Partial<Pipeline>): void =>
        setPipelines(pipelines.map((p, idx) => (idx === pi ? { ...p, ...patch } : p)))
    const removePipe = (pi: number): void =>
        removeFromStore(() => useSettings.getState().pipelines, setPipelines, pi, removedLabel("pipeline", pipelines[pi]?.name))
    const addPipe = (): void =>
        setPipelines([
            ...pipelines,
            { id: crypto.randomUUID(), name: "New pipeline", steps: [] }
        ])

    const setSteps = (pi: number, steps: PipelineStep[]): void => updatePipe(pi, { steps })
    const addStep = (pi: number): void =>
        setSteps(pi, [
            ...pipelines[pi].steps,
            {
                id: crypto.randomUUID(),
                title: "Step " + (pipelines[pi].steps.length + 1),
                agentId: defaultStepAgentId(agents),
                prompt: "",
                fresh: false
            }
        ])
    const updateStep = (pi: number, si: number, patch: Partial<PipelineStep>): void =>
        setSteps(
            pi,
            pipelines[pi].steps.map((st, idx) => (idx === si ? { ...st, ...patch } : st))
        )
    // Keyed by the pipeline's id, not its index: an Undo clicked after the
    // pipelines were reordered must land in the pipeline the step came from.
    const removeStep = (pi: number, si: number): void => {
        const pipeId = pipelines[pi].id
        removeStepWithUndo(
            () => useSettings.getState().pipelines,
            setPipelines,
            pipeId,
            si,
            removedLabel("step", pipelines[pi].steps[si]?.title)
        )
    }
    const moveStep = (pi: number, si: number, dir: -1 | 1): void =>
        setSteps(pi, moveItem(pipelines[pi].steps, si, si + dir))

    const run = (pi: number): void => {
        closeSettings()
        runPipeline(pipelines[pi].id)
    }

    return (
        <div className="settings-section">
            <h3>Agent pipelines</h3>
            <p className="settings-hint" style={{ marginTop: 0 }}>
                A pipeline sends a sequence of prompts to your agents, waiting for each to
                finish before sending the next. Same-agent steps reuse one session, so context
                carries across them. Run from here or the palette (<code>Ctrl+K</code>).
            </p>
            {pipelines.map((p, pi) => (
                <div key={p.id} className="pipe-edit">
                    <div className="pipe-edit-head">
                        <input
                            aria-label="Pipeline name"
                            className="pipe-name"
                            value={p.name}
                            onChange={(e) => updatePipe(pi, { name: e.target.value })}
                        />
                        <button
                            className="btn-min"
                            onClick={() => run(pi)}
                            disabled={!isRunnable(p)}
                            data-tip="Run now"
                        >
                            <Icon name="play" size={11} /> Run
                        </button>
                        <button className="row-remove" aria-label={`Remove ${p.name || "pipeline"}`} data-tip="Remove" onClick={() => removePipe(pi)}>
                            ×
                        </button>
                    </div>
                    {p.steps.map((st, si) => {
                        // Steps that route back to this one (a loop) — surfaced so the
                        // flow is legible instead of hidden in a dropdown value.
                        const loopFrom = p.steps
                            .map((s2, idx) => ({ s2, idx }))
                            .filter(
                                ({ s2 }) =>
                                    (typeof s2.onPass === "object" && s2.onPass.goto === st.id) ||
                                    (typeof s2.onFail === "object" && s2.onFail.goto === st.id)
                            )
                            .map(({ idx }) => idx + 1)
                        const agentProblem = stepAgentProblem(st.agentId, agents)
                        return (
                        <div key={st.id} className="pipe-step">
                            <div className="pipe-step-head">
                                <span className="pipe-step-num">{si + 1}</span>
                                <input
                                    aria-label={`Step ${si + 1} title`}
                                    className="pipe-step-title"
                                    value={st.title}
                                    placeholder="Step title"
                                    onChange={(e) => updateStep(pi, si, { title: e.target.value })}
                                />
                                {loopFrom.length > 0 && (
                                    <span
                                        className="pipe-loop-chip"
                                        data-tip={`Step ${loopFrom.join(", ")} route back to this step`}
                                    >
                                        loop target
                                    </span>
                                )}
                                <select
                                    aria-label={`Step ${si + 1} agent`}
                                    // The select is narrow enough to clip "Removed agent (id)".
                                    data-tip={agentProblem === "removed" ? `Removed agent (${st.agentId})` : undefined}
                                    className="pipe-step-agent"
                                    value={st.agentId}
                                    onChange={(e) => updateStep(pi, si, { agentId: e.target.value })}
                                >
                                    {/* A target that is not in the list must still be the
                                        selected option, or the select shows the first
                                        agent - a target the run will not use. */}
                                    {agentProblem && (
                                        <option value={st.agentId} disabled>
                                            {/* Short enough not to clip under the caret; the tip carries the id. */}
                                            {agentProblem === "removed"
                                                ? "Removed agent"
                                                : `${agents.find((a) => a.id === st.agentId)?.name ?? st.agentId} (normal mode)`}
                                        </option>
                                    )}
                                    {aiModeAgents(agents).map((a) => (
                                        <option key={a.id} value={a.id}>
                                            {a.name}
                                        </option>
                                    ))}
                                </select>
                                <label className="pipe-fresh" data-tip="Start a new session for this step instead of reusing the agent's">
                                    <input
                                        type="checkbox"
                                        checked={st.fresh}
                                        onChange={(e) => updateStep(pi, si, { fresh: e.target.checked })}
                                    />
                                    fresh
                                </label>
                                <button className="btn-min" disabled={si === 0} onClick={() => moveStep(pi, si, -1)} aria-label="Move up" data-tip="Move up">
                                    <Icon name="chevronUp" size={12} />
                                </button>
                                <button className="btn-min" disabled={si === p.steps.length - 1} onClick={() => moveStep(pi, si, 1)} aria-label="Move down" data-tip="Move down">
                                    <Icon name="chevronDown" size={12} />
                                </button>
                                <button className="row-remove" aria-label="Remove step" data-tip="Remove step" onClick={() => removeStep(pi, si)}>
                                    ×
                                </button>
                            </div>
                            {agentProblem && (
                                <p className="settings-hint warn" role="note">
                                    {agentProblem === "removed"
                                        ? "This step's agent no longer exists. Pick one, or the run stops here."
                                        : "This step's agent is a normal-mode command, not an AI agent. Pick one, or the run stops here."}
                                </p>
                            )}
                            <textarea
                                aria-label={`Step ${si + 1} prompt`}
                                className="pipe-step-prompt"
                                value={st.prompt}
                                placeholder="Prompt sent to the agent for this step"
                                onChange={(e) => updateStep(pi, si, { prompt: e.target.value })}
                            />
                            <GateEditor
                                gate={st.gate}
                                onChange={(gate) => updateStep(pi, si, { gate })}
                            />
                            <div className="pipe-step-adv">
                                <label className="pipe-adv-field" data-tip="Wait before running this step">
                                    delay
                                    <input
                                        type="number"
                                        min={0}
                                        className="pipe-adv-delay"
                                        value={st.delayMs ? Math.round(st.delayMs / 1000) : 0}
                                        onChange={(e) =>
                                            updateStep(pi, si, {
                                                delayMs: Math.max(0, Number(e.target.value)) * 1000
                                            })
                                        }
                                    />
                                    s
                                </label>
                                <label className="pipe-fresh" data-tip="Pause for manual Continue before this step runs">
                                    <input
                                        type="checkbox"
                                        checked={!!st.checkpoint}
                                        onChange={(e) => updateStep(pi, si, { checkpoint: e.target.checked })}
                                    />
                                    checkpoint
                                </label>
                            </div>
                            <div className="pipe-step-adv pipe-routing">
                                <span className="pipe-gate-label">routing</span>
                                <label className="pipe-adv-field" data-tip="Where the run goes when this step passes">
                                    on pass
                                    <select
                                        value={encodeTarget(st.onPass)}
                                        onChange={(e) => updateStep(pi, si, { onPass: decodeTarget(e.target.value) })}
                                    >
                                        <option value="">→ next</option>
                                        <option value="stop">⏹ stop</option>
                                        {p.steps
                                            .filter((s) => s.id !== st.id)
                                            .map((s) => (
                                                <option key={s.id} value={"goto:" + s.id}>
                                                    ↪ {s.title || "(untitled)"}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                                <label className="pipe-adv-field" data-tip="Where the run goes when the gate ultimately fails">
                                    on fail
                                    <select
                                        value={encodeTarget(st.onFail)}
                                        onChange={(e) => updateStep(pi, si, { onFail: decodeTarget(e.target.value) })}
                                    >
                                        <option value="">gate default (stop)</option>
                                        <option value="next">→ next</option>
                                        <option value="stop">⏹ stop</option>
                                        {p.steps
                                            .filter((s) => s.id !== st.id)
                                            .map((s) => (
                                                <option key={s.id} value={"goto:" + s.id}>
                                                    ↪ {s.title || "(untitled)"}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                            </div>
                        </div>
                        )
                    })}
                    <button className="btn-min" style={{ marginTop: 6 }} onClick={() => addStep(pi)}>
                        + Add step
                    </button>
                </div>
            ))}
            <button onClick={addPipe} style={{ marginTop: 10 }}>
                + Add pipeline
            </button>

            <TriggersEditor pipelines={pipelines} />
        </div>
    )
}

function AgentsSection(): JSX.Element {
    const agents = useSettings((s) => s.agents)
    // Fresh on mount, and again (debounced) whenever a command is edited - so a
    // mark can never describe a command line the field no longer holds.
    const { report, rechecking, recheck } = useProbe(agents)
    const setAgents = useSettings((s) => s.setAgents)
    const addRecommended = useSettings((s) => s.addRecommended)
    const agentIdleMs = useSettings((s) => s.agentIdleMs)
    const setAgentIdleMs = useSettings((s) => s.setAgentIdleMs)
    // The half-typed field, or null when it is not being edited. The stored
    // value is always clamped; the draft deliberately is not, so a value can be
    // typed a digit at a time (see idleFieldValue / commitIdleMs).
    const [idleDraft, setIdleDraft] = useState<string | null>(null)
    const [envSet, setEnvSet] = useState<Record<string, boolean>>({})
    const storedKeys = useStoredKeys()

    // Which API-key env vars are present in the environment terminals inherit.
    const keyNames = useMemo(
        () => [...new Set(agents.map((a) => a.apiKeyEnv).filter(Boolean))],
        [agents]
    )
    useEffect(() => {
        if (keyNames.length) window.api.env.check(keyNames).then(setEnvSet)
        else setEnvSet({})
    }, [keyNames.join(",")])

    const update = (i: number, patch: Partial<AgentPreset>): void => {
        setAgents(patchAgent(agents, i, patch))
    }
    const remove = (i: number): void =>
        removeFromStore(() => useSettings.getState().agents, setAgents, i, removedLabel("command", agents[i]?.name))
    // Shared with the launcher, which offers the same action at the point where
    // someone actually asks "where are the starter commands?".
    const missing = missingRecommended(agents)
    const add = (mode: RunMode): void =>
        setAgents([
            ...agents,
            {
                id: crypto.randomUUID(),
                name: mode === "normal" ? "New command" : "New agent",
                command: "",
                resumeArgs: "",
                badge: mode === "normal" ? "" : "AGENT",
                apiKeyEnv: "",
                model: "",
                modelEnv: "",
                runMode: mode,
                icon: "",
                category: mode === "normal" ? "" : "AI Agents"
            }
        ])

    return (
        <div className="settings-section">
            <h3>Startup commands</h3>
            <p className="settings-hint" style={{ marginTop: -4 }}>
                A startup command opens a terminal and runs. In <b>AI agent</b> mode it's a CLI
                session with prompts, orchestration and idle detection; in <b>Normal</b> mode it's a
                plain shell that auto-runs the command (a dev server, a build…).
            </p>
            {/* Once, not per row - and keyed off `pathHydrated` rather than off
                "every result is unknown", because `unknown` has a second cause
                (a relative-path command) that this sentence would misreport. */}
            {pathUnreadable(report) && (
                <p className="settings-hint">
                    DevDeck couldn&rsquo;t read your shell&rsquo;s PATH, so none of these were
                    checked.
                </p>
            )}
            {agents.map((a, i) => {
                const overridden = !!a.apiKeyEnv && envSet[a.apiKeyEnv]
                const normal = a.runMode === "normal"
                const mark = rowMark(a, report)
                // A blank NORMAL preset is not this fault: "open a plain shell"
                // is a real thing to do. A blank agent card can run nothing.
                const blankAgent = !normal && isBlankCommand(a.command)
                return (
                    <div key={a.id} className="cmd-edit-card">
                        <div className="cmd-edit-top">
                            <div className="cmd-mode-toggle" role="group" aria-label="Run mode">
                                <button
                                    type="button"
                                    className={normal ? "" : "on"}
                                    aria-pressed={!normal}
                                    onClick={() => update(i, { runMode: "agent" })}
                                >
                                    <Icon name="activity" size={12} />
                                    AI agent
                                </button>
                                <button
                                    type="button"
                                    className={normal ? "on" : ""}
                                    aria-pressed={normal}
                                    onClick={() => update(i, { runMode: "normal" })}
                                >
                                    <Icon name="terminal" size={12} />
                                    Normal
                                </button>
                            </div>
                            <input
                                aria-label="Icon"
                                className="cmd-icon-input"
                                value={a.icon}
                                maxLength={2}
                                placeholder="◆"
                                data-tip="Icon (emoji or glyph, optional)"
                                onChange={(e) => update(i, { icon: e.target.value })}
                            />
                            <input
                                aria-label="Name"
                                className="cmd-name-input"
                                value={a.name}
                                placeholder="Name"
                                onChange={(e) => update(i, { name: e.target.value })}
                            />
                            <button className="row-remove" aria-label={`Remove ${a.name || "command"}`} data-tip="Remove" onClick={() => remove(i)}>
                                ×
                            </button>
                        </div>
                        <div className="cmd-edit-grid">
                            <label htmlFor={`cmd-${i}-command`}>Command</label>
                            <input
                                id={`cmd-${i}-command`}
                                className="cmd-command-input"
                                value={a.command}
                                placeholder={normal ? "npm run dev" : "claude"}
                                onChange={(e) => update(i, { command: e.target.value })}
                            />
                            <label htmlFor={`cmd-${i}-category`}>Category</label>
                            <input
                                id={`cmd-${i}-category`}
                                value={a.category}
                                placeholder={normal ? "Dev Servers" : "AI Agents"}
                                onChange={(e) => update(i, { category: e.target.value })}
                            />
                            {/* The status, on the row it is about and right-aligned
                                in its own column - unpilled, because Settings is a
                                form and eight pills would compete with eight inputs.
                                Its own column rather than beside the field: sharing
                                the field's cell shrank the input a mark's width, so
                                the command you were editing got truncated on exactly
                                the rows that had something to say. Always rendered,
                                empty when there is nothing to say, so the cells that
                                follow keep their columns. A normal-mode preset never
                                gets a mark - a shell line has no binary to look up. */}
                            <span
                                className={
                                    "cmd-path-mark" + (mark?.qualified ? " qualified" : "")
                                }
                                data-tip={mark?.tip}
                            >
                                {mark?.text}
                            </span>
                            {!normal && (
                                <>
                                    <label htmlFor={`cmd-${i}-resume`}>Resume</label>
                                    <input
                                        id={`cmd-${i}-resume`}
                                        value={a.resumeArgs}
                                        placeholder="--continue"
                                        onChange={(e) => update(i, { resumeArgs: e.target.value })}
                                    />
                                    <label htmlFor={`cmd-${i}-resume-by-id`}>Resume by id</label>
                                    <input
                                        id={`cmd-${i}-resume-by-id`}
                                        value={a.resumeIdArgs ?? ""}
                                        placeholder="e.g. --resume {id}"
                                        data-tip="Resumes ONE conversation by id. {id} is replaced with the session id. Leave blank if this CLI can't - blank means DevDeck won't offer to resume by id."
                                        onChange={(e) => update(i, { resumeIdArgs: e.target.value })}
                                    />
                                    <label htmlFor={`cmd-${i}-badge`}>Badge</label>
                                    <input
                                        id={`cmd-${i}-badge`}
                                        value={a.badge}
                                        onChange={(e) =>
                                            update(i, { badge: e.target.value.toUpperCase() })
                                        }
                                    />
                                    <label htmlFor={`cmd-${i}-key-env-var`}>Key env var</label>
                                    <input
                                        id={`cmd-${i}-key-env-var`}
                                        value={a.apiKeyEnv}
                                        placeholder="ANTHROPIC_API_KEY"
                                        className={overridden ? "warn-field" : ""}
                                        onChange={(e) =>
                                            update(i, { apiKeyEnv: e.target.value.trim() })
                                        }
                                    />
                                    <PresetModelFields preset={a} onPatch={(p) => update(i, p)} />
                                </>
                            )}
                        </div>
                        {/* A normal-mode preset still gets its model env and stored
                            key at spawn (main injects by preset, not by mode), so
                            when it carries either, both stay visible and clearable
                            here rather than being silently stripped from a command
                            that may rely on them. */}
                        {normal && a.model && (
                            <div className="cmd-edit-grid">
                                <PresetModelFields preset={a} onPatch={(p) => update(i, p)} />
                            </div>
                        )}
                        {(!normal || storedKeys.stored[a.id]) && (
                            <PresetKeyRow
                                preset={a}
                                stored={!!storedKeys.stored[a.id]}
                                onChanged={storedKeys.refresh}
                            />
                        )}
                        {blankAgent && (
                            // No border on the input, ruled 2026-09-03: DESIGN.md
                            // forbids a warning colour, and a blank command makes a
                            // control inert rather than anything destructive.
                            // The sentence carries it.
                            <div className="agent-note">
                                This command is blank, so its launcher card can&rsquo;t run
                                anything.
                            </div>
                        )}
                        {!normal && overridden && (
                            <div className="agent-warn">
                                <b>{a.apiKeyEnv}</b> is set - {a.name} will bill pay-as-you-go
                                <b> API usage</b> instead of a subscription login. Unset it (and
                                restart DevDeck) to use your subscription.
                            </div>
                        )}
                    </div>
                )
            })}
            <div className="cmd-add-row">
                <button onClick={() => add("agent")}>+ AI agent</button>
                <button onClick={() => add("normal")}>+ Terminal command</button>
                {/* Pending on the button, because this one re-spawns a login
                    shell - 188ms here, seconds with a heavy profile. */}
                <button
                    disabled={rechecking}
                    onClick={recheck}
                    data-tip="Read your shell's PATH again and re-check every AI-agent command against it"
                >
                    {rechecking ? "Re-checking PATH…" : "Re-check PATH"}
                </button>
                {missing.length > 0 && (
                    <button
                        onClick={addRecommended}
                        data-tip="Add the recommended starter commands you don't have yet (no duplicates)"
                    >
                        ↺ Add recommended ({missing.length})
                    </button>
                )}
            </div>
            <div className="setting-row" style={{ marginTop: 18 }}>
                <label htmlFor="set-quiet-after-ms">Quiet after (ms)</label>
                <input
                    id="set-quiet-after-ms"
                    type="number"
                    min={IDLE_MIN}
                    step={100}
                    value={idleFieldValue(idleDraft, agentIdleMs)}
                    onChange={(e) => setIdleDraft(e.target.value)}
                    onBlur={() => {
                        setAgentIdleMs(commitIdleMs(idleDraft, agentIdleMs))
                        setIdleDraft(null)
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur()
                    }}
                    // Escape while a draft is pending CANCELS the edit, and says
                    // so by repainting the stored value. Commit-on-blur made this
                    // the one field whose typing could vanish: the modal's Escape
                    // unmounts the input, and React fires no blur on unmount, so
                    // a typed number was silently dropped and Settings closed on
                    // top of it. Capture, not bubble, and stopPropagation - the
                    // same reasoning as the device-name input below: Modal.tsx
                    // renders children inline and its own Escape handler is a
                    // native bubble-phase listener on a real DOM ancestor, which
                    // therefore runs BEFORE React's bubble dispatch. Only the
                    // capture phase gets in front of it. Escape with no draft
                    // pending is left alone, so it still closes Settings.
                    onKeyDownCapture={(e) => {
                        if (e.key === "Escape" && idleDraft !== null) {
                            e.stopPropagation()
                            setIdleDraft(null)
                        }
                    }}
                />
            </div>
            <p className="settings-hint">
                The first AI agent is the one-click <b>+</b> button; the rest (and your terminal
                commands) are in the ▾ menu. "Key env var" is the API key that would override that
                CLI's subscription login - DevDeck warns when it's present in the environment.
            </p>
        </div>
    )
}

/**
 * Labels for the rule-kind picker. Matched, word for word, to the verbs
 * `describeRule` (TaskBoard.tsx) and `preview()` below use for the same kinds
 * ("contains" / "matches" / "is" / "always") and to the hint paragraph above
 * the rule list, which names "Title matches (glob)" explicitly - so the rule
 * reads the same way whether you're editing it here, reading the hint above,
 * or hovering its Dispatch button on the board. A dropdown option that used a
 * different word ("Title glob") than everywhere else describing the exact
 * same kind was the gap: the hint told you to look for a label that did not
 * exist anywhere in this dropdown.
 */
const RULE_KIND_LABEL: Record<RuleKind, string> = {
    title: "Title contains",
    titleGlob: "Title matches (glob)",
    project: "Project is",
    always: "Always"
}
const RULE_KINDS: RuleKind[] = ["title", "titleGlob", "project", "always"]

function newRoutingRule(agentId: string): RoutingRule {
    return { id: crypto.randomUUID(), enabled: true, kind: "title", pattern: "", agentId }
}

function RoutingSection(): JSX.Element {
    const routingRules = useSettings((s) => s.routingRules)
    const setRoutingRules = useSettings((s) => s.setRoutingRules)
    const defaultAgentId = useSettings((s) => s.defaultAgentId)
    const setDefaultAgentId = useSettings((s) => s.setDefaultAgentId)
    const agents = useSettings((s) => s.agents)
    const projects = useStore((s) => s.projects)
    // Only AI-mode presets can run a dispatched task - the same restriction
    // TaskBoard's override menu applies. Filtered here, in the render body,
    // NOT inside the useSettings selector above: a selector that filters or
    // maps returns a fresh array every render, which zustand reads as a
    // changed value and spins into an infinite render loop (see
    // TaskBoard.tsx:53-57, which documents the same trap for the same data).
    const aiAgents = useMemo(() => aiModeAgents(agents), [agents])
    const aiAgentIds = useMemo(() => new Set(aiAgents.map((a) => a.id)), [aiAgents])

    const updateRule = (i: number, patch: Partial<RoutingRule>): void =>
        setRoutingRules(routingRules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
    const removeRule = (i: number): void =>
        removeFromStore(() => useSettings.getState().routingRules, setRoutingRules, i, "routing rule")
    const moveRule = (i: number, dir: -1 | 1): void =>
        setRoutingRules(moveItem(routingRules, i, i + dir))
    const addRule = (): void => setRoutingRules([...routingRules, newRoutingRule(aiAgents[0]?.id ?? "")])

    // Changing kind changes what the pattern field even means (free text vs.
    // a project id) - carrying the old value across the text/project boundary
    // would leave, say, a project id sitting in a "title" rule's pattern,
    // matching nothing forever with no sign why. Reset it there. But `title`
    // and `titleGlob` are BOTH free text over the same title - someone
    // converting `login` to `*login*` is mid-keystroke on that boundary, not
    // crossing it, and wiping the field back to "" there destroys exactly the
    // typing they're in the middle of doing. Only reset when the pattern's
    // *meaning* actually changes.
    const isFreeText = (kind: RuleKind): boolean => kind === "title" || kind === "titleGlob"
    const changeKind = (i: number, kind: RuleKind): void => {
        const cur = routingRules[i]
        const carriesOver = isFreeText(kind) && isFreeText(cur.kind)
        updateRule(i, {
            kind,
            pattern: carriesOver ? cur.pattern : kind === "project" ? (projects[0]?.id ?? "") : ""
        })
    }

    // The same sentence describeRule (TaskBoard.tsx) builds for the dispatch
    // tooltip, minus its "Routed by rule:" prefix - so the row's own caption
    // never diverges from what the board says once this rule actually fires.
    const preview = (r: RoutingRule): string => {
        switch (r.kind) {
            case "always":
                return "Always"
            case "title":
                return `Title contains "${r.pattern}"`
            case "titleGlob":
                return `Title matches "${r.pattern}"`
            case "project": {
                const name = projects.find((p) => p.id === r.pattern)?.name
                return `Project is ${name ?? "(deleted project)"}`
            }
            default:
                return ""
        }
    }

    return (
        <div className="settings-section">
            <h3>Routing rules</h3>
            <p className="settings-hint" style={{ marginTop: 0 }}>
                Picks which agent a task board's Dispatch button runs, without asking every time.
                Rules are tried top to bottom; the first <b>enabled</b> rule that matches - and
                whose agent still exists - wins. No match falls through to <b>Default agent</b>{" "}
                below, then to the first AI agent preset.
            </p>
            <p className="settings-hint" style={{ marginTop: 0 }}>
                <b>Title contains</b> matches anywhere in the title. <b>Title matches (glob)</b>{" "}
                is anchored to the <i>whole</i> title instead - a bare <code>login</code> only
                matches a card titled exactly "login"; wrap it as <code>*login*</code> to match
                anywhere.
            </p>
            <div className="rule-list">
                {routingRules.map((r, i) => {
                    const patternInert =
                        (r.kind === "title" || r.kind === "titleGlob") && !r.pattern.trim()
                    const projectMissing =
                        r.kind === "project" && !projects.some((p) => p.id === r.pattern)
                    // Checked against the AI-mode subset, same as the <select> below decides
                    // whether to render a disabled ghost option: routing only ever targets an
                    // AI-mode preset (see dispatchBoardTask), so a rule naming a "normal"
                    // (fixed-command) preset is exactly as dead as one naming a deleted agent -
                    // routeAgent skips both. Checking the full `agents` list here would let this
                    // marker disagree with the select right next to it the moment an existing
                    // rule's target agent is flipped to "normal" in the Agents section above.
                    const agentMissing = !aiAgentIds.has(r.agentId)
                    // Same distinction as the project note below: "deleted" is only true
                    // when the id no longer names any agent at all. A preset that still
                    // exists but was flipped to "normal" (fixed-command) mode wasn't
                    // deleted - it just can't run a routed dispatch anymore.
                    const agentGone = agentMissing && !agents.some((a) => a.id === r.agentId)
                    const broken = agentMissing || projectMissing
                    const notes: string[] = []
                    if (agentMissing)
                        notes.push(
                            agentGone
                                ? "its agent was deleted - this rule is skipped"
                                : "its agent is normal-mode (not AI) - this rule is skipped"
                        )
                    if (projectMissing)
                        notes.push(
                            r.pattern
                                ? "its project was deleted - this rule never matches"
                                : "no project assigned - this rule never matches"
                        )
                    if (patternInert) notes.push("empty pattern - this rule never matches")
                    // A glob with no `*` or `?` compiles and "works", but a glob is
                    // ANCHORED - it only fires on a card titled exactly this pattern,
                    // which reads as healthy in the editor while being dead in practice
                    // for almost every real title. "Title matches" scans as "contains"
                    // to most people, so the row needs to say otherwise rather than
                    // let this look identical to a working substring rule.
                    const globNeedsWildcard =
                        r.kind === "titleGlob" && !!r.pattern.trim() && !/[*?]/.test(r.pattern)
                    if (globNeedsWildcard)
                        notes.push(
                            `anchored - matches only a title that is exactly "${r.pattern.trim()}"; use "*${r.pattern.trim()}*" to match anywhere`
                        )

                    return (
                        <div
                            key={r.id}
                            className={
                                "rule-row" +
                                (broken ? " rule-broken" : patternInert ? " rule-inert" : "")
                            }
                        >
                            <div className="rule-row-grid">
                                <input
                                    aria-label="Rule enabled"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={r.enabled}
                                    data-tip="Enabled"
                                    onChange={(e) => updateRule(i, { enabled: e.target.checked })}
                                />
                                <select
                                    aria-label="Rule kind"
                                    className="rule-kind"
                                    value={r.kind}
                                    onChange={(e) => changeKind(i, e.target.value as RuleKind)}
                                >
                                    {RULE_KINDS.map((k) => (
                                        <option key={k} value={k}>
                                            {RULE_KIND_LABEL[k]}
                                        </option>
                                    ))}
                                </select>
                                {r.kind === "always" && (
                                    <span className="rule-pattern rule-pattern-fixed muted small">
                                        matches every card
                                    </span>
                                )}
                                {(r.kind === "title" || r.kind === "titleGlob") && (
                                    <input
                                        aria-label="Rule pattern"
                                        className="rule-pattern"
                                        value={r.pattern}
                                        placeholder={r.kind === "titleGlob" ? "*login*" : "login"}
                                        data-tip={
                                            r.kind === "titleGlob"
                                                ? "Anchored to the whole title - * matches any run of characters, ? matches one"
                                                : "Matches anywhere in the title, case-insensitive"
                                        }
                                        onChange={(e) => updateRule(i, { pattern: e.target.value })}
                                    />
                                )}
                                {r.kind === "project" && (
                                    <select
                                        aria-label="Rule project"
                                        className="rule-pattern"
                                        value={r.pattern}
                                        onChange={(e) => updateRule(i, { pattern: e.target.value })}
                                    >
                                        {projectMissing && (
                                            <option value={r.pattern} disabled>
                                                (deleted project)
                                            </option>
                                        )}
                                        {projects.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name}
                                            </option>
                                        ))}
                                    </select>
                                )}
                                <select
                                    aria-label="Rule agent"
                                    className="rule-agent"
                                    value={r.agentId}
                                    onChange={(e) => updateRule(i, { agentId: e.target.value })}
                                >
                                    {!aiAgentIds.has(r.agentId) && (
                                        <option value={r.agentId} disabled>
                                            {agents.find((a) => a.id === r.agentId)?.name ??
                                                `Removed agent (${r.agentId})`}
                                        </option>
                                    )}
                                    {aiAgents.map((a) => (
                                        <option key={a.id} value={a.id}>
                                            {a.name}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    className="btn-min"
                                    disabled={i === 0}
                                    onClick={() => moveRule(i, -1)}
                                    aria-label="Move up"
                                    data-tip="Move up"
                                >
                                    <Icon name="chevronUp" size={12} />
                                </button>
                                <button
                                    className="btn-min"
                                    disabled={i === routingRules.length - 1}
                                    onClick={() => moveRule(i, 1)}
                                    aria-label="Move down"
                                    data-tip="Move down"
                                >
                                    <Icon name="chevronDown" size={12} />
                                </button>
                                <button
                                    className="row-remove"
                                    aria-label="Remove"
                                    data-tip="Remove"
                                    onClick={() => removeRule(i)}
                                >
                                    ×
                                </button>
                            </div>
                            {notes.length > 0 ? (
                                <div className="rule-note">{notes.join(" · ")}</div>
                            ) : (
                                <div className="rule-preview muted small">{preview(r)}</div>
                            )}
                        </div>
                    )
                })}
            </div>
            <button onClick={addRule} disabled={aiAgents.length === 0}>
                + Add rule
            </button>
            {routingRules.length === 0 && (
                <p className="muted small" style={{ marginTop: 8 }}>
                    No rules yet - every dispatch falls through to Default agent below.
                </p>
            )}

            <div className="setting-row" style={{ marginTop: 18 }}>
                <label htmlFor="set-default-agent">Default agent</label>
                <select id="set-default-agent" value={defaultAgentId} onChange={(e) => setDefaultAgentId(e.target.value)}>
                    <option value="">First AI agent preset</option>
                    {defaultAgentId && !aiAgentIds.has(defaultAgentId) && (
                        <option value={defaultAgentId} disabled>
                            {agents.find((a) => a.id === defaultAgentId)?.name ?? `Removed agent (${defaultAgentId})`}
                        </option>
                    )}
                    {aiAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                            {a.name}
                        </option>
                    ))}
                </select>
            </div>
            {defaultAgentId && !aiAgentIds.has(defaultAgentId) && (
                <div className="rule-note">
                    {agents.some((a) => a.id === defaultAgentId)
                        ? "Default agent is normal-mode (not AI) - falling back to the first AI agent preset."
                        : "Default agent was deleted - falling back to the first AI agent preset."}
                </div>
            )}
            <p className="settings-hint">
                Used when no rule matches (or none is configured). First AI agent preset:
                whichever AI agent is listed first in Startup commands. Normal-mode commands are
                never picked.
            </p>
        </div>
    )
}

function AboutSection(): JSX.Element {
    const [version, setVersion] = useState("")
    const [status, setStatus] = useState<UpdateStatus | null>(null)
    const diag = useCopyDiagnostics("about")
    const [showRecord, setShowRecord] = useState(false)

    useEffect(() => {
        window.api.app.version().then(setVersion)
        return window.api.update.onStatus(setStatus)
    }, [])

    const runCheck = async (): Promise<void> => {
        setStatus({ state: "checking" })
        const r = await window.api.update.check()
        // In dev or on a private repo, check() reports via its return value rather
        // than the event stream - surface that so the button never looks dead.
        if (!r.ok) setStatus({ state: "error", error: r.error })
    }

    // "waiting" too: main refuses a check while an install is armed (index.ts).
    const busy = status?.state === "checking" || status?.state === "downloading" || status?.state === "waiting"
    const statusLine = (): string => {
        switch (status?.state) {
            case "checking":
                return "Checking for updates…"
            case "available":
                return `Update available: ${status.version}`
            case "downloading":
                return `Downloading… ${status.percent ?? 0}%`
            case "ready":
                return `Ready to install: ${status.version}`
            case "waiting":
                return (
                    `Installs when agents are done (${status.busy ?? 0} not reported done yet)` +
                    // Shown only when main reported some: absent means none.
                    (status.unsaved
                        ? ` and every file is saved (${status.unsaved} unsaved in the Editor)`
                        : "")
                )
            case "current":
                return "You're on the latest version."
            case "error":
                return `Update check failed: ${status.error ?? "unknown"}`
            default:
                return ""
        }
    }

    return (
        <div className="settings-section">
            <h3>DevDeck</h3>
            {/* The first-run panel's sentence, verbatim: DevDeck runs claude,
                codex and gemini alike, and About named one vendor. */}
            <p className="settings-hint">
                A cockpit for the projects you already have: terminals, agent sessions, an
                editor and git status, one folder at a time. It runs the agent CLIs you install
                yourself - claude, codex, gemini.
            </p>
            <p className="muted small">Version {version || "…"} · Electron + React</p>

            <div className="update-row">
                <button onClick={runCheck} disabled={busy}>
                    Check for updates
                </button>
                {status?.state === "available" && (
                    <button className="accent" onClick={() => window.api.update.download()}>
                        Download
                    </button>
                )}
                {/* Also while waiting: pressing it then asks whether to keep
                    waiting, stop waiting, or restart now. */}
                {(status?.state === "ready" || status?.state === "waiting") && (
                    <button className="accent" onClick={() => window.api.update.install()}>
                        Restart &amp; install
                    </button>
                )}
                {status?.state === "waiting" && (
                    <button onClick={() => window.api.update.cancelWait()}>Stop waiting</button>
                )}
                {statusLine() && <span className="muted small">{statusLine()}</span>}
            </div>
            <p className="settings-hint">
                DevDeck checks its GitHub releases page for a newer version. If the check can't
                reach it, nothing changes - you can still install a new version by hand.
            </p>

            <h3>Diagnostics</h3>
            <div className="update-row">
                <button disabled={diag.disabled} onClick={diag.onClick}>
                    {diag.label}
                </button>
                {/* Disabled until a record exists to show: an empty <pre> under
                    "Show what's copied" would answer the question with nothing. */}
                <button
                    disabled={diag.text === null}
                    onClick={() => setShowRecord((v) => !v)}
                >
                    {showRecord ? "Hide what's copied" : "Show what's copied"}
                </button>
            </div>
            <DiagnosticsNote state={diag} className="settings-hint" />
            {showRecord && diag.text !== null && (
                <>
                    <pre className="diag-record">{diag.text}</pre>
                    {/* Showing the record IS the answer to "what does this blob
                        contain" - a paragraph describing it would be a second
                        thing that can drift from the first. */}
                    <p className="diag-caption">
                        This is the whole text, exactly as it will be copied. Long values are
                        truncated; whatever was left out is listed under Incomplete.
                    </p>
                </>
            )}
        </div>
    )
}

function NotificationsSection(): JSX.Element {
    const notifications = useSettings((s) => s.notifications)
    const setNotifications = useSettings((s) => s.setNotifications)
    // The capability, from main. Asked on mount rather than at launch: this is
    // the only surface that reads it, and it is a fact about the machine that
    // can change under a running app (a Windows notification setting).
    const notifyState = useStore((s) => s.notifyState)
    const refreshNotifyState = useStore((s) => s.refreshNotifyState)
    useEffect(() => {
        void refreshNotifyState()
    }, [refreshNotifyState])
    // Only an explicit `false` blocks. `null` is "not asked yet", which is not
    // evidence of anything and must not be rendered as a failure.
    const unavailable = notifyState !== null && !notifyState.supported
    return (
        <div className="settings-section">
            <h3>Attention notifications</h3>
            <p className="muted small">
                How DevDeck alerts you when an agent&apos;s terminal isn&apos;t visible: when the
                agent needs you (a bell, or a prompt it is blocked on), and when it finishes a
                turn and waits for your next message.
            </p>
            <div className="setting-row">
                <label htmlFor="set-desktop-notification-loud">Desktop notification when an agent needs you</label>
                {/* `checked` is the setting AND the capability, so this box
                    cannot read on while nothing is being delivered - which is
                    exactly what it did until 2026-09-10: the renderer's
                    notifications were denied by DevDeck's own permission
                    handler and dropped without an error anywhere. It is now
                    sent from main, and this is the honest reading of whether
                    that can work here. */}
                <input
                    id="set-desktop-notification-loud"
                    type="checkbox"
                    className="checkbox"
                    checked={notifications.desktop && !unavailable}
                    disabled={unavailable}
                    onChange={(e) => setNotifications({ desktop: e.target.checked })}
                />
            </div>
            {/* What the toggle says when the capability is absent. Only what
                is actually known gets claimed: `Notification.isSupported()`
                says whether anything can be delivered here, and the OS's own
                `failed` event says Windows turned one down. Neither can tell us
                the user SAW a toast - Focus Assist and quiet hours are
                invisible to the app - so neither sentence says it did. */}
            {unavailable && (
                <p className="settings-hint warn">
                    Desktop notifications aren&apos;t available on this machine, so DevDeck is
                    delivering none and this box stays off. The flag count on the deck and the
                    sound below don&apos;t depend on it.
                </p>
            )}
            {!unavailable && notifyState?.error && (
                <p className="settings-hint warn">
                    Windows turned down the last desktop notification: {notifyState.error}. The
                    flag count on the deck doesn&apos;t depend on this one working.
                </p>
            )}
            <div className="setting-row">
                <label htmlFor="set-sound-when-an-agent-needs-you-lo">Sound when an agent needs you</label>
                <input
                    id="set-sound-when-an-agent-needs-you-lo"
                    type="checkbox"
                    className="checkbox"
                    checked={notifications.sound}
                    onChange={(e) => setNotifications({ sound: e.target.checked })}
                />
            </div>
            <div className="setting-row">
                <label htmlFor="set-sound-when-an-agent-finishes-is-">Sound when an agent finishes and is waiting</label>
                <input
                    id="set-sound-when-an-agent-finishes-is-"
                    type="checkbox"
                    className="checkbox"
                    checked={notifications.waitingSound}
                    onChange={(e) => setNotifications({ waitingSound: e.target.checked })}
                />
            </div>
            <div className="setting-row">
                <label htmlFor="set-desktop-notification-when-an-age">Desktop notification when an agent finishes while DevDeck isn&apos;t focused</label>
                <input
                    id="set-desktop-notification-when-an-age"
                    type="checkbox"
                    className="checkbox"
                    checked={notifications.waitingDesktop}
                    disabled={unavailable}
                    onChange={(e) => setNotifications({ waitingDesktop: e.target.checked })}
                />
            </div>
        </div>
    )
}

/** Relative-time label for a device's last-seen timestamp. Devices can sit
 *  idle for weeks (or forever, under "Never"), so this needs day granularity
 *  beyond the minutes/hours the activity-panel's `ago()` covers. */
function relativeTime(ts: number): string {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
    if (s < 60) return "just now"
    const m = Math.round(s / 60)
    if (m < 60) return `${m}m ago`
    const h = Math.round(m / 60)
    if (h < 24) return `${h}h ago`
    const d = Math.round(h / 24)
    return `${d}d ago`
}

/** Bind chooser: rendered as stacked option cards (not a compact pill row) so
 *  each option's consequence is readable on the option itself - "Local
 *  network"'s LAN-wide exposure has to be visible before it's picked, not
 *  discovered after. `warn` keeps that option's description at full text
 *  color instead of muted, since the two riskier choices shouldn't read as
 *  calmly as the safe one. */
const BIND_OPTIONS: { value: BindMode; title: string; desc: string; warn?: boolean }[] = [
    {
        value: "tailscale",
        title: "Tailscale / VPN",
        desc: "Reachable only over your Tailscale network, from anywhere - the safest choice."
    },
    {
        value: "tunnel",
        title: "Anywhere (Microsoft Dev Tunnels)",
        // The spec's rule: who can read the traffic is said here, before it is
        // turned on, not in a doc.
        desc: "Reachable from any network with no app on the phone: sign in to GitHub or Microsoft on this PC, and once in the phone's browser. Only your account can open the link, and the pairing token is still required. Microsoft runs the relay and can read what passes through it, including your terminal. Nothing is opened on this Wi-Fi.",
        warn: true
    },
    {
        value: "lan",
        title: "Local network",
        // I6: this used to undersell the exposure as "this Wi-Fi/LAN" - the
        // actual bind is 0.0.0.0, every IPv4 interface on the machine, not
        // only the Wi-Fi adapter: any Tailscale/VPN peer if one is up, plus a
        // second NIC, a phone hotspot, a corporate VPN adapter, or a
        // WSL/Hyper-V virtual switch. Reuses the running-status line's wording
        // (below) rather than re-describing the same fact differently in two
        // places - this card is read BEFORE the exposure is accepted, so it's
        // the more important of the two to get right.
        desc: "Binds every network interface on this machine, not just this Wi-Fi - any Tailscale/VPN peer if one is up, plus a second NIC, a hotspot, or a WSL/Hyper-V virtual adapter. Any device reachable on any of those can reach a full terminal here. Only choose this on a network you trust.",
        warn: true
    },
    {
        value: "auto",
        title: "Auto (legacy)",
        // Inherits "lan"'s exposure by reference (see chooseBind in
        // guards.ts) whenever Tailscale isn't up, so it inherited the same
        // understatement - fixed the same way, for the same reason.
        desc: "Uses Tailscale when it's up, otherwise falls back to binding every interface on this machine automatically - the same exposure as Local network, reached without asking. Existing installs were migrated to this; it is not the safe default.",
        warn: true
    }
]

/**
 * The "Anywhere" tunnel's state, one sentence per phase and the one action
 * that moves it forward. A tunnel that is down says why; it never just spins.
 */
function TunnelPanel({
    tunnel,
    signingIn,
    onLogin,
    onRetry
}: {
    tunnel: TunnelStatus
    signingIn: boolean
    onLogin: (provider: "github" | "microsoft") => void
    onRetry: () => void
}): JSX.Element {
    const { phase, account, error, usage } = tunnel
    return (
        <div className="tunnel-panel">
            {phase === "missing" && (
                <div className="settings-hint warn" role="alert">
                    The <code>devtunnel</code> tool isn&apos;t installed. In a terminal, run{" "}
                    <code>winget install Microsoft.devtunnel</code>, then press Retry.
                    <div className="row-inline" style={{ marginTop: 6 }}>
                        <button onClick={onRetry}>Retry</button>
                    </div>
                </div>
            )}
            {phase === "signed-out" && (
                <div className="settings-hint">
                    Sign in once on this PC. Use the same account in your phone&apos;s browser the
                    first time you open the link.
                    <div className="row-inline" style={{ marginTop: 6 }}>
                        <button className="accent" disabled={signingIn} onClick={() => onLogin("github")}>
                            {signingIn ? "Waiting for the browser…" : "Sign in with GitHub"}
                        </button>
                        <button disabled={signingIn} onClick={() => onLogin("microsoft")}>
                            Sign in with Microsoft
                        </button>
                    </div>
                </div>
            )}
            {phase === "starting" && <div className="muted small">Starting the tunnel…</div>}
            {phase === "down" && (
                <div className="settings-hint warn" role="alert">
                    {error ?? "The tunnel is down."}
                    <div className="row-inline" style={{ marginTop: 6 }}>
                        <button onClick={onRetry}>Retry</button>
                    </div>
                </div>
            )}
            {phase === "up" && (
                <div className="muted small">
                    Tunnel up{account ? ` · signed in as ${account}` : ""}. The first time, your phone
                    asks you to sign in to the same account and shows Microsoft&apos;s
                    &quot;developer tunnel&quot; notice. Continue past it.
                </div>
            )}
            <div className="muted small">
                {usage.connections === 0
                    ? "Not used from outside yet."
                    : `Used from outside ${usage.connections} time${usage.connections === 1 ? "" : "s"}${
                          usage.lastAt ? `, last on ${new Date(usage.lastAt).toLocaleDateString()}` : ""
                      }.`}
            </div>
        </div>
    )
}

const EXPIRY_OPTIONS: { value: DeviceTtlDays; label: string }[] = [
    { value: 7, label: "7 days" },
    { value: 30, label: "30 days" },
    { value: 0, label: "Never" }
]

/**
 * Arrow-key roving for a `role="radiogroup"` of buttons: the key both moves
 * the focus and chooses (`choose(j)`), as a native radio group does. The
 * siblings are found on the DOM, since the group's buttons are its children.
 */
function radioGroupKey(
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    count: number,
    choose: (j: number) => void
): void {
    const j = radioKey(e.key, index, count)
    if (j === null) return
    e.preventDefault()
    choose(j)
    const items = Array.from(e.currentTarget.parentElement?.children ?? []) as HTMLElement[]
    focusRoving(items, j)
}

function RemoteSection(): JSX.Element {
    const remote = useSettings((s) => s.remote)
    const setRemote = useSettings((s) => s.setRemote)
    // The verbatim refusal reason from the last start attempt (e.g. no tailnet
    // address found) - null once a start has succeeded.
    const remoteBindError = useSettings((s) => s.remoteBindError)
    const storeRestartServer = useSettings((s) => s.restartServer)
    const [status, setStatus] = useState<ServerStatus | null>(null)
    const [qr, setQr] = useState<string>("")
    // The pairing token lives in main's encrypted device store, not in
    // settings — fetched over IPC rather than read off `remote`.
    const [pairingTok, setPairingTok] = useState<string>("")
    // Hidden unless asked (B9); covers the token row and the link below it.
    const [showTok, setShowTok] = useState(false)
    const [tokCopy, setTokCopy] = useState<"idle" | "copied" | "refused">("idle")
    // Said only after main wrote the new token (regeneratePairingToken throws
    // on a failed write), so "Replaced" is never claimed for a token still live.
    const [regenerated, setRegenerated] = useState(false)
    const [devices, setDevices] = useState<RemoteDevice[]>([])
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editingName, setEditingName] = useState("")
    // Shared by rename and revoke: both are IPC round-trips that can reject,
    // and both need to surface that rather than fail silently.
    const [deviceActionError, setDeviceActionError] = useState<string | null>(null)

    // Derive the URL from what the server is actually bound to, not from what
    // happens to be available. 0.0.0.0 isn't dialable, so show the LAN address —
    // but say plainly that it *is* the LAN. Otherwise the panel can display a
    // private Tailscale address while the server is still listening on every
    // interface, which reads as "private" when it isn't.
    const bound = status?.boundHost ?? null
    // onTailnet/staleBind/unencryptedLan are pulled out into a pure function
    // (remoteBindView.ts) so they're unit-testable independent of the running
    // app - see that file's comment for why that matters here. A `boundWide`
    // field used to live on this view too, but nothing here ever consumed it
    // - `chooseBind` (guards.ts) only ever returns a tailnet address or
    // 0.0.0.0 (pinned by a test in tests/guards.test.ts), so whenever the
    // server is running and NOT on the tailnet, it is wide by construction;
    // there is no third "just this Wi-Fi" case to branch on, so it was
    // removed rather than left as a tested export nothing called.
    const { onTailnet, staleBind, unencryptedLan, viaTunnel } = deriveRemoteBindView(status, remote.bind, remote.tls)
    const pairing = remotePairingView(remote.enabled, status?.running, remoteBindError)
    const bindOpts = bindOptionsFor(BIND_OPTIONS, remote.bind)
    // The one Tab stop of each radio group: the chosen option, or the first
    // when the stored value matches none (so the group is never unreachable).
    const bindStop = Math.max(0, bindOpts.findIndex((o) => o.value === remote.bind))
    const expiryStop = Math.max(0, EXPIRY_OPTIONS.findIndex((o) => o.value === remote.deviceTtlDays))
    // "Replaced" is news about a token nothing serves yet. Once a server runs
    // it serves the new one and the sentence is stale, so the next stop shows
    // the plain "Shown while the server runs." instead.
    const serverRunning = status?.running === true
    useEffect(() => {
        if (serverRunning) setRegenerated(false)
    }, [serverRunning])
    // Only when nothing can be serving the new token: remote off, or a server
    // KNOWN to be stopped. While the status is still unasked it is not said.
    const showReplaced = regenerated && (!remote.enabled || status?.running === false)
    const tunnel = status?.tunnel
    const host = onTailnet ? bound : (status?.lan[0] ?? "")
    const scheme = remote.tls ? "https" : "http"
    const url = viaTunnel
        ? tunnel?.phase === "up" && tunnel.url && pairingTok
            ? `${tunnel.url}/?token=${pairingTok}`
            : ""
        : host && pairingTok
          ? `${scheme}://${host}:${remote.port}/?token=${pairingTok}`
          : ""
    const [signingIn, setSigningIn] = useState(false)
    // Sign in through the devtunnel CLI (opens the browser), then restart so
    // the tunnel starts with the new account.
    const tunnelLogin = async (provider: "github" | "microsoft"): Promise<void> => {
        setSigningIn(true)
        try {
            await window.api.server.tunnelLogin(provider)
            await restartServer()
        } finally {
            setSigningIn(false)
        }
    }
    // An installed iOS Home-Screen app keeps its own cookies, so pairing in
    // Safari does not carry over - the link has to reach the phone as text.
    // "refused" is its own state: the main-process clipboard reports false
    // when the write fails, and the button must not say "Copied" then.
    const [copyState, setCopyState] = useState<"idle" | "copied" | "refused">("idle")

    // Routes through the store's restartServer so `remoteBindError` has
    // exactly one writer (setRemote's debounced apply is the other caller of
    // the same underlying function) rather than this button bypassing it with
    // its own separate stop/start that could leave the reason stale either way.
    const restartServer = async (): Promise<void> => {
        await storeRestartServer()
        setStatus(await window.api.server.status())
    }

    // I2: `regeneratePairingToken` now uses the throwing `writeStore`, not the
    // swallowing `save`, precisely so a failed write surfaces here instead of
    // the panel displaying (and QR-encoding) a "new" token while the store
    // still holds the old, possibly-leaked one live.
    const regenerateToken = async (): Promise<void> => {
        setDeviceActionError(null)
        try {
            setPairingTok(await window.api.devices.regeneratePairingToken())
            setRegenerated(true)
        } catch (err) {
            setDeviceActionError(`Regenerate failed: ${ipcMessage(err, "no reason given")}`)
        }
    }

    useEffect(() => {
        let on = true
        window.api.devices
            .pairingToken()
            .then((t) => on && setPairingTok(t))
            .catch(
                (err) =>
                    on &&
                    setDeviceActionError(
                        `Pairing token failed: ${ipcMessage(err, "no reason given")}`
                    )
            )
        return () => {
            on = false
        }
    }, [])

    useEffect(() => {
        let on = true
        const tick = (): void => {
            window.api.server.status().then((s) => on && setStatus(s))
        }
        tick()
        const iv = setInterval(tick, 2000)
        return () => {
            on = false
            clearInterval(iv)
        }
    }, [])

    useEffect(() => {
        if (url) QRCode.toDataURL(url, { margin: 1, width: 190 }).then(setQr)
        else setQr("")
    }, [url])

    // Reverts the label after a moment; also drops a stale "Copied" the
    // instant the URL changes (e.g. Regenerate), since it described the old link.
    useEffect(() => {
        if (copyState === "idle") return
        const t = setTimeout(() => setCopyState("idle"), 2000)
        return () => clearTimeout(t)
    }, [copyState])
    useEffect(() => setCopyState("idle"), [url])
    useEffect(() => {
        if (tokCopy === "idle") return
        const t = setTimeout(() => setTokCopy("idle"), 1500)
        return () => clearTimeout(t)
    }, [tokCopy])

    const copyLink = async (): Promise<void> => {
        if (!url) return
        const ok = await window.api.clipboard.writeText(url).catch(() => false)
        setCopyState(ok ? "copied" : "refused")
    }

    // The device list is the only mitigation against a leaked pairing token
    // (it never expires and regenerating it deliberately spares already-paired
    // devices), so it polls on its own rather than only refreshing after a
    // rename/revoke - a device idling out under the current TTL policy, or
    // enrolling from another window, should show up here without a reload.
    useEffect(() => {
        let on = true
        const tick = (): void => {
            window.api.devices.list(remote.deviceTtlDays).then((d) => on && setDevices(d))
        }
        tick()
        const iv = setInterval(tick, 5000)
        return () => {
            on = false
            clearInterval(iv)
        }
    }, [remote.deviceTtlDays])

    const refreshDevices = async (): Promise<void> => {
        setDevices(await window.api.devices.list(remote.deviceTtlDays))
    }

    const startRename = (d: RemoteDevice): void => {
        setEditingId(d.id)
        setEditingName(d.name)
    }

    const commitRename = async (id: string): Promise<void> => {
        const name = editingName.trim()
        setEditingId(null)
        // Clear any stale error BEFORE the empty-name early return - otherwise
        // cancelling a rename by blanking the field leaves a stale "Rename
        // failed…" from a previous attempt on screen with nothing to clear it.
        setDeviceActionError(null)
        if (!name) return
        try {
            await window.api.devices.rename(id, name)
            await refreshDevices()
        } catch (err) {
            // Unlike revoke, a failed rename isn't a security problem - but
            // swallowing it left the input silently reverting to the old
            // name on the next 5s poll with no explanation at all, which is
            // its own kind of confusing. Surface it the same way.
            setDeviceActionError(`Rename failed: ${ipcMessage(err, "no reason given")}`)
        }
    }

    // Revoke is the one security promise this whole panel makes, and
    // `devices.revoke` throws on a write failure precisely so a caller doesn't
    // report success when the device is actually still paired - swallowing
    // that here would be the UI half of the exact bug the throw exists to
    // prevent, so a failed revoke surfaces verbatim instead.
    const revoke = async (id: string): Promise<void> => {
        setDeviceActionError(null)
        try {
            await window.api.devices.revoke(id)
            await refreshDevices()
        } catch (err) {
            setDeviceActionError(`Revoke failed: ${ipcMessage(err, "no reason given")}`)
        }
    }

    return (
        <div className="settings-section">
            <h3>Remote access (mobile)</h3>
            <div className="setting-row">
                <label htmlFor="set-remote-enable">Enable</label>
                <input
                    id="set-remote-enable"
                    type="checkbox"
                    className="checkbox"
                    checked={remote.enabled}
                    onChange={(e) => setRemote({ enabled: e.target.checked })}
                />
            </div>
            {/* Under Enable, not at the end of a 970px scroll: the decision is
                made at this checkbox, so what it risks is read here. */}
            <p className="settings-hint risk">
                A remote terminal can run commands on this machine. Keep the token private,
                prefer Tailscale or Anywhere over forwarding the port on your router (never
                expose it publicly yourself), and turn this off when not needed.
            </p>

            {/* The single most consequential choice in this panel: which
                interface the server binds. Rendered as full option cards
                (not a compact pill row) so the exposure each one carries is
                readable before it's picked, not discovered after. */}
            <div className="remote-subhead">Network</div>
            {/* A chosen card, like the theme cards: ring + check. To a screen
                reader it is a radio group (aria-checked, one Tab stop, arrows
                choose), so the choice that decides what is exposed is as plain
                to it as it is to the eye. */}
            <div className="bind-options" role="radiogroup" aria-label="Network">
                {bindOpts.map((opt, i) => (
                    <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        className={
                            "bind-option" +
                            (remote.bind === opt.value ? " on" : "") +
                            (opt.warn ? " warn" : "")
                        }
                        aria-checked={remote.bind === opt.value}
                        tabIndex={i === bindStop ? 0 : -1}
                        onKeyDown={(e) =>
                            radioGroupKey(e, i, bindOpts.length, (j) => setRemote({ bind: bindOpts[j].value }))
                        }
                        onClick={() => setRemote({ bind: opt.value })}
                    >
                        {remote.bind === opt.value && <Icon name="check" size={12} className="card-check" />}
                        <div className="bind-option-title">{opt.title}</div>
                        <div className="bind-option-desc">{opt.desc}</div>
                    </button>
                ))}
            </div>
            {/* Verbatim, unparaphrased — e.g. "No tailnet address found. Start
                Tailscale, or choose Local network." Shown right under the
                chooser that caused it, not buried in the status block below,
                so picking Tailscale with no tailnet up reads as a refusal
                and not as the panel silently doing nothing. */}
            {!status?.running && remoteBindError && (
                <div className="settings-hint warn" role="alert">
                    {remoteBindError}
                </div>
            )}

            <div className="remote-subhead">Device expiry</div>
            <div className="remote-seg" role="radiogroup" aria-label="Device expiry">
                {EXPIRY_OPTIONS.map((opt, i) => (
                    <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        className={remote.deviceTtlDays === opt.value ? "on" : ""}
                        aria-checked={remote.deviceTtlDays === opt.value}
                        tabIndex={i === expiryStop ? 0 : -1}
                        onKeyDown={(e) =>
                            radioGroupKey(e, i, EXPIRY_OPTIONS.length, (j) =>
                                setRemote({ deviceTtlDays: EXPIRY_OPTIONS[j].value })
                            )
                        }
                        onClick={() => setRemote({ deviceTtlDays: opt.value })}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>
            <p className="muted small">
                How long a paired device can sit idle before it&apos;s dropped automatically -
                using it resets the window. Revoke a device by hand any time below.{" "}
                <b>Shortening this drops any device already idle past the new window within
                seconds</b> - re-pairing is the only way back, even while remote access is off.
            </p>

            <div className="setting-row">
                <label htmlFor="remote-port">Port</label>
                <PortField id="remote-port" value={remote.port} onCommit={(port) => setRemote({ port })} />
            </div>
            {/* Regenerate always, remote on or off, server or not: a leaked
                token must be replaceable before anything is exposed again.
                The token itself, Show and Copy wait for a server to pair with. */}
            {pairing.showTokenRow && (
                <div className="setting-row">
                    <label>Pairing token</label>
                    <div className="accent-controls token-controls">
                        {pairing.showTokenValue ? (
                            <>
                            <code className={"token" + (showTok ? "" : " masked")}>
                                {pairingTok ? (showTok ? pairingTok : maskToken(pairingTok)) : "(loading…)"}
                            </code>
                            <button onClick={() => setShowTok((v) => !v)} disabled={!pairingTok}>
                                {showTok ? "Hide" : "Show"}
                            </button>
                            <button
                                disabled={!pairingTok}
                                onClick={() =>
                                    void window.api.clipboard
                                        .writeText(pairingTok)
                                        .catch(() => false)
                                        .then((ok) => setTokCopy(ok ? "copied" : "refused"))
                                }
                            >
                                {tokCopy === "copied" ? "Copied" : tokCopy === "refused" ? "Couldn't copy" : "Copy"}
                            </button>
                            </>
                        ) : (
                            <span className="muted small">
                                {showReplaced
                                    ? "Replaced. The old token no longer pairs; the new one is used when the server starts."
                                    : remote.enabled
                                      ? "Shown while the server runs."
                                      : "Shown while remote access is on and the server runs."}
                            </span>
                        )}
                        <button onClick={() => void regenerateToken()}>Regenerate</button>
                    </div>
                </div>
            )}
            <div className="setting-row">
                <label htmlFor="set-https-self-signed">HTTPS (self-signed)</label>
                <input
                    id="set-https-self-signed"
                    type="checkbox"
                    className="checkbox"
                    checked={remote.tls && !viaTunnel}
                    disabled={viaTunnel}
                    data-tip={viaTunnel ? "The tunnel already serves the phone over HTTPS" : undefined}
                    onChange={(e) => setRemote({ tls: e.target.checked })}
                />
            </div>

            {remote.enabled && (
                <div className="remote-connect">
                    <div className="remote-status">
                        {pairing.serverLine}
                        {/* Say what it's reachable on, not just that it's up.
                            Not on the tailnet means wide (0.0.0.0) - every
                            interface on this machine INCLUDING Tailscale if
                            it's up, not "just this Wi-Fi": with bind=lan/auto
                            and a tailnet present, any tailnet peer can reach
                            it too. There is no third, narrower case to state
                            here - chooseBind (guards.ts) never returns
                            anything but a tailnet address or 0.0.0.0 (pinned
                            by a test in tests/guards.test.ts), so "running and
                            not on the tailnet" only ever means wide. */}
                        {status?.running &&
                            (viaTunnel
                                ? " · this PC only, reached through your private Dev Tunnel"
                                : onTailnet
                                  ? " · Tailscale only (reachable anywhere on your tailnet)"
                                  : " · every interface on this machine (this Wi-Fi, and any tailnet peer if Tailscale is up)")}
                        {/* Why there is no QR, where "not running" is said. The
                            refusal is also under Network, where the choice that
                            caused it is made; this one is not an alert, so a
                            screen reader hears it once. */}
                        {pairing.stoppedNote && <div className="remote-status-note">{pairing.stoppedNote}</div>}
                    </div>
                    {viaTunnel && status?.running && tunnel && (
                        <TunnelPanel
                            tunnel={tunnel}
                            signingIn={signingIn}
                            onLogin={(p) => void tunnelLogin(p)}
                            onRetry={() => void restartServer()}
                        />
                    )}
                    {staleBind && (
                        <div className="settings-hint risk" role="alert">
                            Tailscale came up after the server started, so it&apos;s still
                            listening on <b>every interface</b>, including this Wi-Fi — not just
                            your tailnet. Restart it to bind privately.
                            <div className="row-inline" style={{ marginTop: 6 }}>
                                <button onClick={() => void restartServer()}>Restart remote</button>
                            </div>
                        </div>
                    )}
                    {/* M8: gated on status?.running, not just `url` being
                        computable. `host` falls back to `status.lan[0]` -
                        physically-detected LAN addresses, which exist whether
                        or not anything is actually listening - so picking
                        Tailscale with the tailnet down used to show a red
                        refusal, "stopped", AND a scannable QR to an address
                        nothing was listening on. */}
                    {status?.running && url ? (
                        <div className="remote-url-block">
                            {qr && <img className="qr" src={qr} alt="connect QR" />}
                            <div>
                                <div className="muted small">Open on your phone:</div>
                                <code className="token url">{showTok ? url : maskTokenInUrl(url)}</code>
                                <div className="row-inline" style={{ marginTop: 6 }}>
                                    <button onClick={() => void copyLink()}>
                                        {copyState === "copied"
                                            ? "Copied"
                                            : copyState === "refused"
                                              ? "Couldn't copy"
                                              : "Copy link"}
                                    </button>
                                </div>
                                <div className="muted small" style={{ marginTop: 6 }}>
                                    On iPhone, after Add to Home Screen, open the icon and paste this
                                    link if it asks to pair. Anyone who can reach this PC with the
                                    link can pair a device, so send it only to yourself, and
                                    Regenerate afterwards if it went through a chat or email.
                                </div>
                                {/* unencryptedLan is keyed on what's actually BOUND
                                    (onTailnet), not on whether Tailscale merely happens to
                                    be installed - see remoteBindView.ts. The copy has to
                                    match: it fires just as correctly for someone who HAS
                                    Tailscale but chose Local network, so it must not claim
                                    no Tailscale address exists or tell them to install
                                    something they already have - the fix is to use it, via
                                    the chooser above, not install it again. */}
                                {unencryptedLan && (
                                    <div className="settings-hint risk" role="alert">
                                        This link is not going over Tailscale - it&apos;s a plain-LAN{" "}
                                        <code>http://</code> link, so the token and everything you type
                                        travel <b>unencrypted</b> over Wi-Fi. Switch <b>Network</b> to{" "}
                                        <b>Tailscale / VPN</b> above, or turn on <b>HTTPS</b>.
                                    </div>
                                )}
                                {remote.tls && (
                                    <div className="settings-hint">
                                        Self-signed HTTPS: your phone will warn “connection not
                                        private” the first time - accept it once. The link (and token)
                                        are then encrypted even on plain LAN. Accepting the warning
                                        does <b>not</b> make the page a secure context, so browser
                                        notifications stay limited to a tab you have open.
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : status?.running && !viaTunnel ? (
                        <div className="muted small">Detecting network address…</div>
                    ) : null}
                </div>
            )}

            {/* The pairing token never expires and enrols unlimited devices,
                and regenerating it deliberately spares already-paired
                devices - so anyone who ever learned it keeps a device that
                survives regeneration. Per-device revoke is the only real
                mitigation, which is why this list is here rather than being
                a convenience. */}
            <div className="remote-subhead">Paired devices</div>
            {deviceActionError && (
                <div className="settings-hint warn" role="alert">
                    {deviceActionError}
                </div>
            )}
            <div className="device-list">
                {devices.length === 0 ? (
                    <p className="muted small">
                        {/* The QR only exists while the server runs; "above"
                            pointed at nothing when it was off or refused. */}
                        {pairing.noDevices}
                    </p>
                ) : (
                    devices.map((d) => (
                        <div className="device-row" key={d.id}>
                            {editingId === d.id ? (
                                <input
                                    aria-label="Device name"
                                    className="device-name-input"
                                    autoFocus
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onBlur={() => void commitRename(d.id)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") void commitRename(d.id)
                                    }}
                                    // Capture, not bubble: Modal.tsx renders its children
                                    // inline (no portal), and its own Escape handler is a
                                    // *native* bubble-phase listener on the modal div - a
                                    // real DOM ancestor of this input that sits between it
                                    // and React's root-delegated dispatcher. Real bubble
                                    // order reaches that listener before React's bubble
                                    // dispatch ever runs, so a same-phase stopPropagation
                                    // here (the LaunchOptions.tsx:128 pattern, which has no
                                    // competing Modal listener to race) would never even
                                    // fire. Capture runs first, so stopping it here is what
                                    // actually pre-empts Modal's handler, ejecting-from-
                                    // Settings only cancels the rename instead.
                                    onKeyDownCapture={(e) => {
                                        if (e.key === "Escape") {
                                            e.stopPropagation()
                                            setEditingId(null)
                                        }
                                    }}
                                />
                            ) : (
                                <button
                                    type="button"
                                    className="device-name"
                                    onClick={() => startRename(d)}
                                    data-tip="Click to rename"
                                >
                                    {d.name}
                                </button>
                            )}
                            <span className="device-lastseen muted small">
                                {relativeTime(d.lastSeenAt)}
                            </span>
                            {/* Neutral by design: five devices with an accent Revoke
                                each would be five accents on screen. Only the danger
                                semantic (on hover) marks this as destructive. */}
                            <button
                                type="button"
                                className="btn-min danger device-revoke"
                                onClick={() => void revoke(d.id)}
                            >
                                Revoke
                            </button>
                        </div>
                    ))
                )}
            </div>

        </div>
    )
}

function ProxySection(): JSX.Element {
    const proxy = useSettings((s) => s.proxy)
    const setProxy = useSettings((s) => s.setProxy)
    return (
        <div className="settings-section">
            <h3>Corporate proxy</h3>
            <div className="setting-row">
                <label htmlFor="set-proxy-enable">Enable</label>
                <input
                    id="set-proxy-enable"
                    type="checkbox"
                    className="checkbox"
                    checked={proxy.enabled}
                    onChange={(e) => setProxy({ enabled: e.target.checked })}
                />
            </div>
            <div className="setting-row">
                <label htmlFor="set-proxy-url">Proxy URL</label>
                <input
                    id="set-proxy-url"
                    type="text"
                    placeholder="e.g. http://proxy.corp:8080"
                    value={proxy.url}
                    onChange={(e) => setProxy({ url: e.target.value })}
                />
            </div>
            <div className="setting-row">
                <label htmlFor="set-no-proxy-hosts">No-proxy hosts</label>
                <input
                    id="set-no-proxy-hosts"
                    type="text"
                    placeholder="e.g. localhost,127.0.0.1,.internal"
                    value={proxy.noProxy}
                    onChange={(e) => setProxy({ noProxy: e.target.value })}
                />
            </div>
            <div className="setting-row">
                <label htmlFor="set-extra-ca-cert">Extra CA cert</label>
                <div className="accent-controls">
                    <input
                        id="set-extra-ca-cert"
                        type="text"
                        placeholder="e.g. C:\path\to\corp-ca.pem"
                        value={proxy.caPath}
                        onChange={(e) => setProxy({ caPath: e.target.value })}
                    />
                    <button
                        onClick={async () => {
                            const p = await window.api.fs.pickFile([
                                { name: "Certificates", extensions: ["pem", "crt", "cer", "ca"] },
                                { name: "All files", extensions: ["*"] }
                            ])
                            if (p) setProxy({ caPath: p })
                        }}
                    >
                        Browse…
                    </button>
                </div>
            </div>
            <p className="settings-hint">
                Sets <code>HTTP(S)_PROXY</code>, <code>NO_PROXY</code> and{" "}
                <code>NODE_EXTRA_CA_CERTS</code> for <b>newly-opened</b> terminals and the tools
                they run (npm, git, dotnet, gh). Existing terminals keep their old environment —
                reopen them to pick up a change. The updater isn't routed through the proxy yet.
            </p>
        </div>
    )
}

/**
 * The shell picker, derived from `SHELL_LABELS` so a new `ShellKind` cannot be
 * added to the union and forgotten here - this was the third hand-kept copy of
 * the same list.
 *
 * `custom` keeps its own label: the record names a *running* shell ("Starting
 * Custom shell..."), while this is a menu entry whose ellipsis promises a text
 * field. Same value, two jobs, so the strings are deliberately not shared.
 */
const SHELL_PICKER_LABELS: Partial<Record<ShellKind, string>> = { custom: "Custom…" }
const SHELLS: { value: ShellKind; label: string }[] = (
    Object.keys(SHELL_LABELS) as ShellKind[]
).map((value) => ({ value, label: SHELL_PICKER_LABELS[value] ?? SHELL_LABELS[value] }))

// Same list the F1 overlay shows - see ../shortcuts.ts. This table used to be
// its own hand-kept array and had fallen ten bindings and one renamed feature
// behind it.
const SHORTCUTS = shortcutGroups(DECK_VIEWS.map((v) => v.name))

/**
 * After a click on a row's Remove button, keep keyboard focus in the list:
 * once the row is gone, focus the Remove button now at the same position
 * (else the last one), else the section's first control. It acts only when
 * focus was actually lost, so a confirm dialog that opened keeps its focus.
 */
function keepFocusAfterRemove(target: EventTarget, content: HTMLElement | null): void {
    const btn = target instanceof Element ? target.closest<HTMLElement>(".row-remove") : null
    if (!btn || !content) return
    const at = [...content.querySelectorAll<HTMLElement>(".row-remove")].indexOf(btn)
    requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected) return
        const left = [...content.querySelectorAll<HTMLElement>(".row-remove")]
        const next =
            left[Math.min(at, left.length - 1)] ??
            content.querySelector<HTMLElement>(".settings-section button:not(:disabled), .settings-section input, .settings-section select")
        next?.focus()
    })
}

export function SettingsModal(): JSX.Element {
    const s = useSettings()
    // Opened at a section (the palette's "Settings: X"), the first frame is
    // already that section: starting on Appearance and switching in an effect
    // left the Modal's initial focus on Appearance while the stripe moved on.
    const [section, setSection] = useState<Section>(() =>
        s.settingsSection && isSection(s.settingsSection) ? s.settingsSection : "appearance"
    )
    // One scroller serves every section, so without this a section opened at
    // the previous one's offset - partway down its second card, heading and
    // intro off screen. Layout effect: reset before paint, no visible jump.
    const contentRef = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
        contentRef.current?.scrollTo(0, 0)
    }, [section])

    // The nav scrolls, and at 900x600 "Settings: About" opened with the
    // active item below the fold: no visible stripe, and the only ring on
    // Appearance. Keep the open section's item in view, and when the nav has
    // focus on another item (a deep link switched the section under it),
    // move focus with the section so ring and stripe agree.
    const navRef = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
        const item = navRef.current?.querySelector<HTMLElement>(".settings-nav-item.active")
        if (!item) return
        item.scrollIntoView({ block: "nearest" })
        const focused = document.activeElement
        if (focused !== item && focused instanceof HTMLElement && focused.matches(".settings-nav-item")) item.focus()
    }, [section])

    // Honour a deep-link (e.g. the palette's "Edit pipelines…"), so a buried
    // section can be reached directly instead of hunting through the nav.
    // `request` re-runs it when the same section is asked for again after the
    // nav (local state only) has moved elsewhere.
    const wanted = s.settingsSection
    const request = s.settingsRequest
    useEffect(() => {
        if (wanted && isSection(wanted)) setSection(wanted)
    }, [wanted, request])

    // A setting picked from the palette: once its section has rendered, scroll
    // to it, focus it and mark it (settingTarget.ts). One-shot - the request is
    // cleared as it is honoured, so going to another section and back does not
    // mark it again. Runs after the layout effect above has reset the scroll.
    const focusId = s.settingsFocus
    const unmark = useRef<(() => void) | null>(null)
    useEffect(() => {
        const step = settingFocusStep(focusId, section)
        if (step.kind === "idle") return
        // The request names its own section, so a pick made while Settings
        // was open on another one still lands (see settingFocusStep).
        if (step.kind === "switch") return setSection(step.section)
        useSettings.setState({ settingsFocus: null })
        if (step.kind === "drop" || !focusId) return
        unmark.current?.()
        unmark.current = focusSettingRow(focusId, contentRef.current)
    }, [focusId, section])
    useEffect(() => () => unmark.current?.(), [])

    // A removed row takes its focused Remove button with it, and focus fell
    // back to the nav. keepFocusAfterRemove (below) puts it on the row now in
    // that place, else the section's first control.

    // Ctrl+Z answers the newest removal's Undo. The toast sits outside the
    // Modal's focus trap, so this is the keyboard's only way to it. A text
    // field keeps its own Ctrl+Z, and with no removal toast the key passes.
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            if (!ctrlZReachesUndo(e, e.target as HTMLInputElement | null)) return
            if (runLatestUndo()) {
                e.preventDefault()
                e.stopPropagation()
            }
        }
        window.addEventListener("keydown", onKey, true)
        return () => window.removeEventListener("keydown", onKey, true)
    }, [])

    return (
        <Modal
            onClose={s.closeSettings}
            className="settings-modal"
            labelledBy="settings-modal-title"
            initialFocus=".settings-nav-item.active"
        >
                {/* One Tab stop (the open section), arrows between sections:
                    fifteen stops stood between the modal and its first field. */}
                <div
                    className="settings-nav"
                    ref={navRef}
                    onKeyDown={(e) => {
                        const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".settings-nav-item")]
                        const to = listKey(e.key, items.indexOf(e.target as HTMLButtonElement), items.length)
                        if (to === null) return
                        e.preventDefault()
                        focusRoving(items, to)
                        const key = items[to].dataset.section
                        if (key && isSection(key)) setSection(key)
                    }}
                >
                    <div className="settings-nav-title" id="settings-modal-title">
                        Settings
                    </div>
                    {SECTIONS.map((sec, i) => (
                        <Fragment key={sec.key}>
                            {sec.group !== SECTIONS[i - 1]?.group && (
                                <div className="settings-nav-group">
                                    {sec.group}
                                </div>
                            )}
                            <button
                                type="button"
                                className={"settings-nav-item" + (section === sec.key ? " active" : "")}
                                aria-current={section === sec.key ? "page" : undefined}
                                tabIndex={section === sec.key ? 0 : -1}
                                data-section={sec.key}
                                onClick={() => setSection(sec.key)}
                            >
                                {sec.label}
                            </button>
                        </Fragment>
                    ))}
                </div>

                <div
                    className="settings-content"
                    ref={contentRef}
                    onClickCapture={(e) => keepFocusAfterRemove(e.target, contentRef.current)}
                >
                    <button className="settings-close" aria-label="Close" data-tip="Close (Esc)" onClick={s.closeSettings}>
                        ×
                    </button>

                    {section === "appearance" && (
                        <div className="settings-section">
                            <h3>Appearance</h3>
                            <div className="setting-row">
                                <label htmlFor="appearance-match-system">Match system light / dark</label>
                                <input
                                    id="appearance-match-system"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.appearance.matchSystem}
                                    onChange={(e) => s.setAppearance({ matchSystem: e.target.checked })}
                                />
                            </div>
                            <div className="setting-row">
                                {/* Under Match system the only choice left is which
                                    dark - Washi is the one light theme - so the
                                    row names that and offers only the dark cards. */}
                                <label id="set-theme-label">{s.appearance.matchSystem ? "Dark theme" : "Theme"}</label>
                                <div className="theme-cards" role="group" aria-labelledby="set-theme-label">
                                    {THEME_LIST.filter((t) => !s.appearance.matchSystem || t.mode === "dark").map((t) => {
                                        const on = s.appearance.matchSystem
                                            ? s.appearance.darkTheme === t.id
                                            : s.appearance.theme === t.id
                                        return (
                                            <button
                                                type="button"
                                                key={t.id}
                                                className={"theme-card" + (on ? " on" : "")}
                                                aria-pressed={on}
                                                onClick={() => s.setAppearance({ theme: t.id })}
                                            >
                                                {/* The check is the selected state's form: on a light
                                                    ground a border alone was the thinnest marker in the app. */}
                                                {on && (
                                                    <Icon name="check" size={12} className="card-check" />
                                                )}
                                                <div
                                                    className="theme-swatch"
                                                    style={{ background: t.vars["--bg"] }}
                                                >
                                                    {/* Accent, ok, text: three marks that read on
                                                        the theme's own ground. A --bg-2 dot was 1.07:1
                                                        on --bg, so Slate's card showed two dots. */}
                                                    <span style={{ background: t.accent }} />
                                                    <span style={{ background: t.vars["--ok"] }} />
                                                    <span style={{ background: t.vars["--text"] }} />
                                                </div>
                                                <span className="theme-name">{t.label}</span>
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>
                            {/* Says which theme each side gets, so the picker
                                shrinking to two cards is explained where it happens. */}
                            {s.appearance.matchSystem && (
                                <div className="setting-row appearance-match-hint">
                                    <p className="settings-hint">
                                        Washi while Windows is in light mode, the dark theme above while
                                        it is in dark mode. Switches as soon as Windows does.
                                    </p>
                                </div>
                            )}
                            <div className="setting-row">
                                <label id="set-style-label">Style</label>
                                <div className="style-cards" role="group" aria-labelledby="set-style-label">
                                    {STYLE_LIST.map((st) => (
                                        <button
                                            type="button"
                                            key={st.id}
                                            className={"style-card" + (s.appearance.style === st.id ? " on" : "")}
                                            aria-pressed={s.appearance.style === st.id}
                                            onClick={() => s.setAppearance({ style: st.id })}
                                        >
                                            {s.appearance.style === st.id && (
                                                <Icon name="check" size={12} className="card-check" />
                                            )}
                                            <span className="style-name">{st.label}</span>
                                            <span className="style-desc">{st.description}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="setting-row">
                                <label id="set-accent-label">Accent color</label>
                                <div className="accent-controls" role="group" aria-labelledby="set-accent-label">
                                    <input
                                        type="color"
                                        aria-label="Custom accent colour"
                                        data-tip="Pick any accent colour"
                                        value={s.appearance.accent}
                                        onChange={(e) =>
                                            s.setAppearance({ accent: e.target.value })
                                        }
                                    />
                                    <div className="swatches">
                                        {/* The painted theme's mode picks the list: a
                                            dark-ground swatch is under 3:1 on Washi. */}
                                        {ACCENT_PRESETS[THEMES[s.appearance.theme].mode].map((c, i) => (
                                            <button
                                                type="button"
                                                key={c}
                                                className="swatch"
                                                style={{ background: c }}
                                                aria-label={
                                                    "Accent: " + ACCENT_PRESET_NAMES[THEMES[s.appearance.theme].mode][i]
                                                }
                                                data-tip={ACCENT_PRESET_NAMES[THEMES[s.appearance.theme].mode][i]}
                                                aria-pressed={s.appearance.accent === c}
                                                onClick={() => s.setAppearance({ accent: c })}
                                            />
                                        ))}
                                    </div>
                                    <button
                                        onClick={() =>
                                            s.setAppearance({
                                                accent: THEMES[s.appearance.theme].accent
                                            })
                                        }
                                    >
                                        Reset
                                    </button>
                                </div>
                            </div>
                            <p className="settings-hint">
                                Three themes - Slate and Sumi (dark) and Washi (light) - each
                                applied across the UI, terminal, and editor. A style sets shape
                                and depth on top of any theme. The accent is the one highlight
                                colour: the selected tab, the main action, focus, and the
                                terminal and editor cursor.
                            </p>
                        </div>
                    )}

                    {section === "terminal" && (
                        <div className="settings-section">
                            <h3>Terminal</h3>
                            <div className="setting-row">
                                <label htmlFor="set-default-shell">Default shell</label>
                                <select
                                    id="set-default-shell"
                                    value={s.terminal.shell}
                                    onChange={(e) =>
                                        s.setTerminal({ shell: e.target.value as ShellKind })
                                    }
                                >
                                    {SHELLS.map((sh) => (
                                        <option key={sh.value} value={sh.value}>
                                            {sh.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            {s.terminal.shell === "custom" && (
                                <div className="setting-row">
                                    <label htmlFor="set-shell-path">Shell path</label>
                                    <input
                                        id="set-shell-path"
                                        value={s.terminal.customShellPath}
                                        placeholder="C:\\path\\to\\shell.exe"
                                        onChange={(e) =>
                                            s.setTerminal({ customShellPath: e.target.value })
                                        }
                                    />
                                </div>
                            )}
                            <p className="settings-hint">
                                Shell changes apply to newly opened terminals.
                            </p>
                            {window.api.windowsBuild !== undefined && <GitBashPathRow />}
                            <div className="setting-row">
                                <label htmlFor="set-font-family">Font family</label>
                                <input
                                    id="set-font-family"
                                    value={s.terminal.fontFamily}
                                    onChange={(e) =>
                                        s.setTerminal({ fontFamily: e.target.value })
                                    }
                                />
                            </div>
                            <FontFamilyNote value={s.terminal.fontFamily} />
                            <div className="setting-row">
                                <label htmlFor="set-term-font-size">Font size</label>
                                <BoundedNumber
                                    id="set-term-font-size"
                                    value={s.terminal.fontSize}
                                    min={FONT_SIZE_MIN}
                                    max={FONT_SIZE_MAX}
                                    onCommit={(fontSize) => s.setTerminal({ fontSize })}
                                />
                            </div>
                            <div className="setting-row">
                                <label htmlFor="set-scrollback-lines">Scrollback lines</label>
                                <BoundedNumber
                                    id="set-scrollback-lines"
                                    value={s.terminal.scrollback}
                                    min={SCROLLBACK_MIN}
                                    max={SCROLLBACK_MAX}
                                    step={1000}
                                    onCommit={(scrollback) => s.setTerminal({ scrollback })}
                                />
                            </div>
                            <p className="settings-hint">
                                How far back each pane keeps output ({SCROLLBACK_MIN.toLocaleString()}–
                                {SCROLLBACK_MAX.toLocaleString()}). At {s.terminal.scrollback.toLocaleString()}{" "}
                                lines that is about {scrollbackMbPerPane(s.terminal.scrollback)} MB of
                                memory per full pane, hidden panes included. Lowering it drops the oldest
                                lines of open panes.
                            </p>
                            <div className="setting-row">
                                <label htmlFor="set-resume-agent-conversations-on-la">Resume agent conversations on launch</label>
                                <input
                                    id="set-resume-agent-conversations-on-la"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.terminal.autoResumeAgents}
                                    onChange={(e) =>
                                        s.setTerminal({ autoResumeAgents: e.target.checked })
                                    }
                                />
                            </div>
                            <p className="settings-hint">
                                Restored agent panes go back to their own conversation when
                                DevDeck can tell which one it is, say so when it inferred it, and
                                ask when it can&rsquo;t. Off: every restored agent pane shows the
                                Resume / Start fresh card.
                            </p>
                            <div className="setting-row">
                                <label htmlFor="set-keep-shell-output-between-runs">Keep shell output between runs</label>
                                <input
                                    id="set-keep-shell-output-between-runs"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.terminal.persistShellOutput}
                                    onChange={(e) => {
                                        s.setTerminal({ persistShellOutput: e.target.checked })
                                        if (!e.target.checked) void scrollbackKeeper.disable()
                                    }}
                                />
                            </div>
                            <p className="settings-hint">
                                A reopened shell pane shows its last output, dimmed, above the new
                                shell. Everything the shell printed is saved in DevDeck&rsquo;s
                                folder on this computer - including tokens, and the output of an
                                agent you started by typing its command in the shell. It is deleted
                                when you close the pane. Panes opened as agents are never saved.
                                Turning this off deletes everything saved.
                            </p>
                            <div className="setting-row">
                                <label htmlFor="set-ctrl-c-copies-selected-text">Ctrl+C copies selected text</label>
                                <input
                                    id="set-ctrl-c-copies-selected-text"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.terminal.ctrlCCopies}
                                    onChange={(e) => s.setTerminal({ ctrlCCopies: e.target.checked })}
                                />
                            </div>
                            <p className="settings-hint">
                                With text selected, Ctrl+C copies it instead of interrupting, as
                                in Windows Terminal. With nothing selected it always interrupts.
                                A selection scrolled out of view still counts - click the terminal
                                to clear it. Off: Ctrl+C always interrupts; Ctrl+Shift+C still
                                copies.
                            </p>
                            <div className="setting-row">
                                <label htmlFor="set-confirm-multi-line-paste">Confirm multi-line paste</label>
                                <input
                                    id="set-confirm-multi-line-paste"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.terminal.confirmMultilinePaste}
                                    onChange={(e) =>
                                        s.setTerminal({ confirmMultilinePaste: e.target.checked })
                                    }
                                />
                            </div>
                            <p className="settings-hint">
                                Asks before pasting several lines into a shell that would run each
                                one as you paste it. Shells and agents that take a paste as one
                                block (bracketed paste) are never asked.
                            </p>
                        </div>
                    )}

                    {section === "editor" && (
                        <div className="settings-section">
                            <h3>Editor</h3>
                            <div className="setting-row">
                                <label htmlFor="set-editor-font-size">Font size</label>
                                <BoundedNumber
                                    id="set-editor-font-size"
                                    value={s.editor.fontSize}
                                    min={FONT_SIZE_MIN}
                                    max={FONT_SIZE_MAX}
                                    onCommit={(fontSize) => s.setEditor({ fontSize })}
                                />
                            </div>
                            <div className="setting-row">
                                <label htmlFor="set-tab-size">Tab size</label>
                                <BoundedNumber
                                    id="set-tab-size"
                                    value={s.editor.tabSize}
                                    min={1}
                                    max={8}
                                    onCommit={(tabSize) => s.setEditor({ tabSize })}
                                />
                            </div>
                            <div className="setting-row">
                                <label htmlFor="set-word-wrap">Word wrap</label>
                                <input
                                    id="set-word-wrap"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.editor.wordWrap}
                                    onChange={(e) => s.setEditor({ wordWrap: e.target.checked })}
                                />
                            </div>
                            <div className="setting-row">
                                <label htmlFor="set-minimap">Minimap</label>
                                <input
                                    id="set-minimap"
                                    type="checkbox"
                                    className="checkbox"
                                    checked={s.editor.minimap}
                                    onChange={(e) => s.setEditor({ minimap: e.target.checked })}
                                />
                            </div>
                        </div>
                    )}

                    {section === "agents" && (
                        <>
                            <AgentsSection />
                            <ModelsYouUse />
                            <RoutingSection />
                        </>
                    )}

                    {section === "ideas" && <IdeasSettingsSection />}

                    {section === "snippets" && <SnippetsSection />}

                    {section === "pipelines" && <PipelinesSection />}

                    {section === "git" && <GitSection />}

                    {section === "ssh" && <SshSection />}

                    {section === "mcp" && <McpSection />}

                    {section === "remote" && <RemoteSection />}
                    {section === "proxy" && <ProxySection />}
                    {section === "notifications" && <NotificationsSection />}

                    {section === "shortcuts" && (
                        <div className="settings-section">
                            <h3>Keyboard shortcuts</h3>
                            {SHORTCUTS.map((g) => (
                                <div key={g.title}>
                                    <h4>{g.title}</h4>
                                    <table className="shortcuts-table">
                                        <tbody>
                                            {g.items.map(([k, v]) => {
                                                const { label, note } = descParts(v)
                                                return (
                                                    <tr key={k}>
                                                        <td>
                                                            <Keys keys={k} />
                                                        </td>
                                                        <td>
                                                            {label}
                                                            {note && <span className="shortcut-note muted small">{note}</span>}
                                                        </td>
                                                    </tr>
                                                )
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ))}
                        </div>
                    )}

                    {section === "about" && <AboutSection />}
                </div>
        </Modal>
    )
}
