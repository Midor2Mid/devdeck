import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { useSettings, type AgentPreset } from "../src/renderer/src/settings"
import { useConfirm } from "../src/renderer/src/confirm"
import { leaf } from "../src/renderer/src/layout"
import { ptyCreateOpts } from "../src/renderer/src/paneSpawn"
import { PROMPT_SETTLE_MS } from "../src/renderer/src/promptGate"
import { stubApi } from "./helpers/stubApi"

// The first prompt into a fresh agent. Where the CLI takes it as an argument it
// travels on the launch line and nothing is typed; otherwise it is typed, and
// the typed path fails closed at any dialog.

const TERM = "t-trust"
let ptyData: (e: { id: string; data: string; replay?: boolean }) => void = () => undefined
let ptyExit: (e: { id: string; exitCode: number }) => void = () => undefined
let inputs: { id: string; data: string }[] = []

const SHELL_PROMPT = "\x1b[?25lPS D:\\repo> aider\r\n"
const DIALOG = "\x1b[2J\x1b[1mDo you trust the files in this folder?\x1b[0m\r\n 1. Yes, proceed\r\n 2. No, exit"
const MCP_DIALOG = "\x1b[2JNew MCP server found in .mcp.json: devdeck\r\n\u276f 1. Use this and all future MCP servers"
const BANNER = "\x1b[1mAider\x1b[0m\r\n> "

function preset(id: string, command: string): AgentPreset {
    return {
        id,
        name: id,
        command,
        resumeArgs: "",
        badge: "",
        apiKeyEnv: "",
        model: "",
        modelEnv: "",
        runMode: "agent",
        icon: "",
        category: ""
    }
}

function install(): void {
    stubApi({
        pty: {
            onData: (fn: typeof ptyData) => {
                ptyData = fn
                return (): void => undefined
            },
            onExit: (fn: typeof ptyExit) => {
                ptyExit = fn
                return (): void => undefined
            },
            kill: (): void => undefined,
            input: (id: string, data: string): void => {
                inputs.push({ id, data })
            },
            buffer: async () => ({ buffer: "", exitCode: undefined })
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async () => ({ supported: true, error: null }),
            onActivate: () => (): void => undefined
        },
        attention: { onDeclared: () => (): void => undefined },
        triggers: { onFired: () => (): void => undefined },
        projects: {
            list: async () => ({ projects: [], activeId: null }),
            setActive: async () => undefined
        },
        workspace: { load: async () => ({ ok: false, reason: "missing" }), save: (): void => undefined },
        settings: { save: (): void => undefined },
        ledger: { append: (): void => undefined, read: async () => [] },
        git: { changes: async () => [], fullDiff: async () => "+SECRET_DIFF_LINE\n" }
    } as never)
}

function seed(agent: AgentPreset, title = "Fix the login redirect"): void {
    useSettings.setState({
        agents: [agent],
        routingRules: [],
        defaultAgentId: agent.id,
        terminal: { ...useSettings.getState().terminal, shell: "powershell" }
    })
    useConfirm.setState({ current: null })
    useStore.setState({
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: Date.now() }],
        termAgents: { [TERM]: agent.id },
        tabsByProject: { p1: [{ id: "tab1", name: "x 1", root: leaf(TERM) }] },
        activeTabByProject: { p1: "tab1" },
        boardTasks: [{ id: "c1", projectId: "p1", title, column: "todo", createdAt: Date.now() }],
        activity: [],
        lastAgentTermId: TERM
    })
    inputs = []
}

/** Dispatch the card, answer the confirm, and return the spawned pane. */
async function dispatch(): Promise<{ done: Promise<boolean>; term: string }> {
    const done = useStore.getState().dispatchBoardTask("c1", { worktree: false })
    for (let i = 0; i < 20 && !useConfirm.getState().current; i++) await vi.advanceTimersByTimeAsync(5)
    useConfirm.getState().answer(true)
    await vi.advanceTimersByTimeAsync(20)
    const term = useStore.getState().boardTasks.find((t) => t.id === "c1")?.termId as string
    expect(term).toBeTruthy()
    return { done, term }
}

const sent = (re: RegExp): number => inputs.filter((i) => re.test(i.data)).length
const acts = (re: RegExp): number => useStore.getState().activity.filter((a) => re.test(a.label)).length

describe("the first prompt into a fresh agent", () => {
    beforeAll(async () => {
        install()
        await useStore.getState().init()
    })
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it("goes on Claude's launch line under PowerShell, and nothing is typed after", async () => {
        seed(preset("claude", "claude"))
        const { done, term } = await dispatch()
        expect(await done).toBe(true)
        const line = useStore.getState().takeLaunchCommand(term)
        expect(line).toBe("claude 'Task: Fix the login redirect'")
        // What the pane hands main as the command it types into the shell.
        const opts = ptyCreateOpts({
            termId: term,
            cmd: line,
            cols: 80,
            rows: 24,
            projectId: "p1",
            agentId: "claude",
            preset: preset("claude", "claude"),
            mcp: { enabled: false, token: "" },
            shell: useSettings.getState().resolveShell("powershell")
        })
        expect(opts?.initialCommand).toBe("claude 'Task: Fix the login redirect'")
        // Even a trust dialog later is the agent's to handle: nothing is typed.
        ptyData({ id: term, data: DIALOG })
        await vi.advanceTimersByTimeAsync(5000)
        expect(inputs).toHaveLength(0)
        // One-shot: a restart or remount must not replay the task.
        expect(useStore.getState().takeLaunchCommand(term)).toBeUndefined()
        // The stored command stays the bare one, for restart and undo-close.
        expect(useStore.getState().termInit[term]).toBe("claude")
    })

    it("quotes a hostile title so the shell cannot act on it", async () => {
        seed(preset("codex", "codex"), "it's done; $(calc) `calc` \u2019; calc")
        const { done, term } = await dispatch()
        await done
        expect(useStore.getState().takeLaunchCommand(term)).toBe("codex 'Task: it''s done; $(calc) `calc` ''; calc'")
        expect(inputs).toHaveLength(0)
    })

    it("falls back to typing for a CLI not known to take a prompt argument", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        expect(useStore.getState().takeLaunchCommand(term)).toBeUndefined()
        ptyData({ id: term, data: BANNER })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        await done
        expect(sent(/^Fix the login redirect\r$/)).toBe(1)
    })

    // R1: one word would be argv the CLI reads as a subcommand (`claude update`).
    it.each(["update", "logout", "-p evil"])("launches a card titled %j as a prompt, never a subcommand", async (title) => {
        seed(preset("claude", "claude"), title)
        const { done, term } = await dispatch()
        await done
        expect(useStore.getState().takeLaunchCommand(term)).toBe(`claude 'Task: ${title}'`)
        expect(inputs).toHaveLength(0)
    })

    // R2: ordinary punctuation keeps a known CLI on the launch line.
    it.each([
        ["100% done!", "claude 'Task: 100\uff05 done\uff01'"],
        ['say "hi"', "claude 'Task: say \uff02hi\uff02'"]
    ])("keeps %j on the launch line under PowerShell", async (title, line) => {
        seed(preset("claude", "claude"), title)
        const { done, term } = await dispatch()
        await done
        expect(useStore.getState().takeLaunchCommand(term)).toBe(line)
        ptyData({ id: term, data: "> " })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        expect(inputs).toHaveLength(0)
    })

    it.each([
        ["cmd", 'claude "Task: say \uff02hi\uff02 100\uff05"'],
        ["gitbash", "claude 'Task: say \"hi\" 100%'"]
    ])("quotes for the %s shell", async (shell, line) => {
        seed(preset("claude", "claude"), 'say "hi" 100%')
        // Git Bash resolves only once main has found it (audit2 TERMINAL-3).
        useSettings.setState({
            terminal: { ...useSettings.getState().terminal, shell: shell as never },
            detectedGitBash: "C:\\Git\\bin\\bash.exe"
        })
        const { done, term } = await dispatch()
        await done
        expect(useStore.getState().takeLaunchCommand(term)).toBe(line)
        expect(inputs).toHaveLength(0)
    })

    it("starts a known CLI without the prompt when the shell cannot carry it, and types nothing", async () => {
        seed(preset("claude", "claude"))
        useSettings.setState({ terminal: { ...useSettings.getState().terminal, shell: "wsl" } })
        const { done, term } = await dispatch()
        await done
        // The pane spawns its bare stored command.
        expect(useStore.getState().takeLaunchCommand(term)).toBeUndefined()
        expect(useStore.getState().termInit[term]).toBe("claude")
        ptyData({ id: term, data: "> " })
        await vi.advanceTimersByTimeAsync(5000)
        expect(inputs).toHaveLength(0)
        expect(acts(/the task was not sent — .*type the card's title into the agent/)).toBe(1)
    })

    it("types nothing when the agent shows a trust dialog, and says what to do", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        ptyData({ id: term, data: SHELL_PROMPT })
        ptyData({ id: term, data: DIALOG })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        await done
        expect(inputs).toHaveLength(0)
        expect(acts(/asked for approval first — the task was not sent; answer it, then type/)).toBe(1)
    })

    it("types nothing into the shell after the dialog is declined", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        ptyData({ id: term, data: DIALOG })
        await vi.advanceTimersByTimeAsync(200)
        // "No, exit": the agent quits and the shell prints its prompt again.
        ptyData({ id: term, data: "\r\nPS D:\\repo> " })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        await done
        expect(inputs).toHaveLength(0)
        expect(acts(/asked for approval first/)).toBe(1)
    })

    it("types nothing at an MCP server approval either", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        ptyData({ id: term, data: MCP_DIALOG })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        await done
        expect(inputs).toHaveLength(0)
        expect(acts(/asked for approval first/)).toBe(1)
    })

    it("ignores a replayed dialog, which is a transcript and not the agent asking now", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        ptyData({ id: term, data: DIALOG, replay: true })
        ptyData({ id: term, data: BANNER })
        await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
        await done
        expect(sent(/Fix the login redirect/)).toBe(1)
        expect(acts(/asked for approval/)).toBe(0)
    })

    it("still sends past the deadline for a CLI that prints nothing", async () => {
        seed(preset("aider", "aider"))
        const { done } = await dispatch()
        await vi.advanceTimersByTimeAsync(3200)
        await done
        expect(sent(/Fix the login redirect/)).toBe(1)
        expect(acts(/printed nothing/)).toBe(1)
    })

    it("stops waiting at once when the pane is closed, with no report and no retarget", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        // Something else became the latest agent meanwhile.
        useStore.setState({ lastAgentTermId: "other-pane" })
        useStore.getState().closePaneSilent(term)
        let settled = false
        void done.then(() => {
            settled = true
        })
        await vi.advanceTimersByTimeAsync(10)
        expect(settled).toBe(true)
        expect(inputs).toHaveLength(0)
        expect(useStore.getState().lastAgentTermId).toBe("other-pane")
        expect(acts(/approval|printed nothing|not sent/)).toBe(0)
    })

    it("stops waiting at once when the process exits", async () => {
        seed(preset("aider", "aider"))
        const { done, term } = await dispatch()
        useStore.setState({ lastAgentTermId: "other-pane" })
        ptyExit({ id: term, exitCode: 1 })
        let settled = false
        void done.then(() => {
            settled = true
        })
        await vi.advanceTimersByTimeAsync(10)
        expect(settled).toBe(true)
        expect(inputs).toHaveLength(0)
        expect(useStore.getState().lastAgentTermId).toBe("other-pane")
        expect(acts(/approval|printed nothing|not sent/)).toBe(0)
    })

    it("hands a fresh Claude the diff request on its launch line, never the diff", async () => {
        seed(preset("claude", "claude"))
        const p = useStore.getState().aiOnDiff("/repo", "review", "claude")
        await vi.advanceTimersByTimeAsync(20)
        await p
        const term = useStore.getState().lastAgentTermId as string
        const line = useStore.getState().takeLaunchCommand(term) ?? ""
        expect(line.startsWith("claude '")).toBe(true)
        expect(line).toContain("git diff HEAD")
        expect(line).not.toContain("SECRET_DIFF_LINE")
        expect(inputs).toHaveLength(0)
    })

    it("launches each review lens with its prompt, typing nothing", async () => {
        seed(preset("claude", "claude"))
        const p = useStore.getState().startReview(["correctness" as never, "security" as never])
        await vi.advanceTimersByTimeAsync(20)
        await p
        const terms = Object.keys(useStore.getState().termAgents).filter((id) => id !== TERM)
        const lines = terms.map((t) => useStore.getState().takeLaunchCommand(t)).filter(Boolean)
        expect(lines.length).toBeGreaterThanOrEqual(2)
        expect(lines.some((l) => /security vulnerabilities/.test(l as string))).toBe(true)
        expect(inputs).toHaveLength(0)
    })
})
