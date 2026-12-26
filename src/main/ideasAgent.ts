import { spawn, spawnSync } from "child_process"
import { existsSync } from "fs"
import { readFile } from "fs/promises"
import { dirname, join } from "path"
import { constants as osConstants, setPriority } from "os"
import type { IdeaModel } from "../shared/ideas"
import { probeCommand } from "./which"
import { shellEnv } from "./shellPath"
import { system32Exe } from "./sysExe"

/**
 * One isolated, headless `claude -p` process per Ideas agent stage.
 *
 * Security shape, and why each piece is here:
 * - argv is an array and `shell: false`. The `--settings` / `--mcp-config` JSON
 *   and the empty-string `--tools ""` / `--setting-sources ""` must reach claude
 *   as distinct argv entries; a shell would re-split or drop them.
 * - The prompt goes on STDIN, never argv: it embeds transcript text, which is
 *   untrusted, and a command line is visible to every process and length-capped.
 * - Isolation (no CLAUDE.md, no memory, no hooks, no MCP, no tools unless the
 *   Market stage asks for the two web tools) comes from claude's own flags, not
 *   from inspecting the prompt. `--bare` is NOT used: it skips keychain reads and
 *   so breaks the user's sign-in.
 * - The child env is scrubbed (see `childEnv`).
 */

/**
 * How to start claude without a shell: the program, and the arguments that go
 * before claude's own. The native build is `{ cmd: "...claude.exe", args: [] }`;
 * an npm install is `{ cmd: "...node.exe", args: ["...cli.js"] }`.
 */
export interface ClaudeLaunch {
    cmd: string
    args: string[]
}

/**
 * What the claude lookup found. `unsupported`: a claude is on PATH (an npm
 * shim) but DevDeck could not turn it into a shell-free launch.
 */
export type ClaudeLookup = { state: "found"; launch: ClaudeLaunch } | { state: "missing" } | { state: "unsupported" }

/** What one agent stage asks of claude. */
export interface AgentCall {
    system: string
    user: string
    tools: "none" | "web"
    model: IdeaModel
    cwd: string
    timeoutMs: number
    signal: AbortSignal
    /**
     * Run the claude process below normal priority (the automatic daily run,
     * spec 5.2), so it does not compete with the user's own work. Best-effort:
     * only the direct child is lowered; anything it spawns inherits that on
     * Windows, and a refusal is ignored rather than failing the stage.
     */
    lowPriority?: boolean
}

/** `detail` is never the prompt: only claude's result text or the tail of its stderr. */
export type AgentOutcome =
    | { ok: true; text: string; tokens: number }
    | { ok: false; reason: "timeout" | "cancelled" | "exit" | "auth" | "envelope"; detail: string }

/** Stdout cap. A runaway child must not grow main's heap without bound. */
const MAX_STDOUT = 2 * 1024 * 1024
/** How much stderr tail is kept for `detail`. */
const STDERR_TAIL = 4096

/**
 * The verified isolation argument set (claude 2.1.347, 2026-12-15) plus
 * `autoMemoryEnabled:false`. The canary showed `--setting-sources ""` alone does
 * NOT stop claude loading the user's per-project auto-memory (MEMORY.md for the
 * cwd) into context: the "NONE" probe returned the memory index at 2970 tokens.
 * With the key set it returns NONE at 825 tokens. Pure.
 * The prompt is deliberately absent: it is written to stdin.
 */
export function buildClaudeArgs(c: Pick<AgentCall, "system" | "tools" | "model">): string[] {
    const args = [
        "-p",
        "--output-format", "json",
        "--model", c.model,
        "--no-session-persistence",
        "--setting-sources", "",
        "--settings", JSON.stringify({ disableAllHooks: true, autoMemoryEnabled: false }),
        "--strict-mcp-config",
        "--mcp-config", JSON.stringify({ mcpServers: {} })
    ]
    if (c.tools === "web") args.push("--tools", "WebSearch", "--allowedTools", "WebSearch")
    else args.push("--tools", "")
    args.push("--system-prompt", c.system)
    return args
}

/**
 * The environment the child gets. Ideas uses the user's own claude sign-in only,
 * so an API key in main's env must not silently switch billing/identity; a
 * CLAUDE_CODE_* or CLAUDECODE var could re-enable config or nest-session
 * behaviour; and NODE_TLS_REJECT_UNAUTHORIZED=0 would turn off TLS checks for a
 * process that carries the user's credentials. Pure; does not mutate `base`.
 */
export function childEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = { ...base }
    for (const k of Object.keys(out)) {
        // Windows env names are case-insensitive, so compare upper-cased.
        const u = k.toUpperCase()
        if (
            u === "NODE_TLS_REJECT_UNAUTHORIZED" ||
            u === "CLAUDECODE" ||
            // An npm-installed claude is launched as `node <entry>`, and node
            // reads NODE_OPTIONS (--require, --import, --inspect...) at startup:
            // that is code injected into a process that holds the user's sign-in.
            u === "NODE_OPTIONS" ||
            // Prompts carry transcript text and must go only to Claude through the
            // user's own sign-in: no other key or token, no redirected endpoint
            // (base URLs, Bedrock/Vertex URLs), no extra headers. The whole
            // prefix, not a list: a list misses the next variable claude adds.
            u.startsWith("ANTHROPIC_") ||
            u.startsWith("CLAUDE_CODE_")
        ) {
            delete out[k]
        }
    }
    return out
}

/**
 * Did the parent process have a NODE_OPTIONS (any case, non-empty)? childEnv
 * drops it, so a user who relies on it (`--use-system-ca` behind a TLS-
 * intercepting proxy) gets an opaque certificate failure; the Ideas run names
 * it in a failure note instead of leaving that to be guessed.
 */
export function hasNodeOptions(base: NodeJS.ProcessEnv): boolean {
    return Object.keys(base).some((k) => k.toUpperCase() === "NODE_OPTIONS" && !!base[k]?.trim())
}

const AUTH_RE = /log ?in|auth|credential|\/login/i

/** Parse claude's `--output-format json` envelope. Pure. */
export function readEnvelope(stdout: string): AgentOutcome {
    let j: unknown
    try {
        j = JSON.parse(stdout)
    } catch {
        return { ok: false, reason: "envelope", detail: "claude's output was not JSON" }
    }
    if (!j || typeof j !== "object" || Array.isArray(j)) {
        return { ok: false, reason: "envelope", detail: "claude's output was not a JSON object" }
    }
    const o = j as Record<string, unknown>
    if (typeof o.result !== "string") {
        return { ok: false, reason: "envelope", detail: "claude's output had no result text" }
    }
    if (o.is_error === true) {
        return { ok: false, reason: AUTH_RE.test(o.result) ? "auth" : "exit", detail: o.result.slice(0, 500) }
    }
    const u = (o.usage && typeof o.usage === "object" ? o.usage : {}) as Record<string, unknown>
    const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)
    const tokens =
        n(u.input_tokens) + n(u.output_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens)
    return { ok: true, text: o.result, tokens }
}

/** Pids of claude processes started by runAgent that have not exited yet. */
const live = new Set<number>()

/**
 * Kill every claude tree runAgent started that is still running, synchronously.
 * For app teardown: the process exits right after teardown returns, and an
 * async `taskkill` loses that race (the measured note on pty.ts `reapTree`) -
 * the CLI's own children would then outlive DevDeck. Never throws.
 */
export function killAllSync(
    spawnSyncFn: (cmd: string, args: string[], opts: object) => unknown = spawnSync,
    killFn: (pid: number, signal: string) => void = (pid, sig) => process.kill(pid, sig)
): void {
    for (const pid of [...live]) {
        try {
            // By absolute System32 path, never the bare name: a bare name is
            // looked up in the cwd first on Windows (sysExe.ts).
            const taskkill = process.platform === "win32" ? system32Exe("taskkill") : null
            if (taskkill) {
                spawnSyncFn(taskkill, ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true, timeout: 5000 })
            } else {
                killFn(pid, "SIGKILL")
            }
        } catch {
            /* already gone, or taskkill refused: keep going with the rest */
        }
    }
}

/**
 * Run one agent stage. Resolves exactly once; never rejects.
 * `spawnFn` is also used for `taskkill`, so a test can observe the kill.
 * `setPriorityFn` is injectable so a test can observe the low-priority call.
 */
export function runAgent(
    exe: string | ClaudeLaunch,
    call: AgentCall,
    spawnFn: typeof spawn = spawn,
    setPriorityFn: (pid: number, priority: number) => void = setPriority
): Promise<AgentOutcome> {
    return new Promise((resolve) => {
        let done = false
        let timer: ReturnType<typeof setTimeout> | undefined
        // Raw Buffers, decoded once on close: decoding per chunk turns a multibyte
        // UTF-8 character split across two pipe reads into U+FFFD.
        const outChunks: Buffer[] = []
        let stdoutBytes = 0
        let overflow = false
        let errTail: Buffer = Buffer.alloc(0)

        const finish = (o: AgentOutcome): void => {
            if (done) return
            done = true
            if (timer) clearTimeout(timer)
            call.signal.removeEventListener("abort", onAbort)
            resolve(o)
        }

        if (call.signal.aborted) return resolve({ ok: false, reason: "cancelled", detail: "cancelled before start" })

        let child: ReturnType<typeof spawn>
        try {
            // A launch's own args (an npm install's JS entry) go first; claude's
            // argv follows unchanged, still as an array and still with no shell.
            const launch: ClaudeLaunch = typeof exe === "string" ? { cmd: exe, args: [] } : exe
            child = spawnFn(launch.cmd, [...launch.args, ...buildClaudeArgs(call)], {
                cwd: call.cwd,
                // Second lock on auto-memory, in case the settings key is renamed.
                env: { ...childEnv(process.env), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
                shell: false,
                windowsHide: true,
                stdio: ["pipe", "pipe", "pipe"]
            })
        } catch (err) {
            return resolve({ ok: false, reason: "exit", detail: `could not start claude: ${(err as Error).message}` })
        }

        // Tracked until the process actually exits ('close'/'error'), not until
        // this call resolves: a cancelled child is still dying when finish runs.
        const pid = child.pid
        if (pid !== undefined) {
            live.add(pid)
            child.on("close", () => live.delete(pid))
            child.on("error", () => live.delete(pid))
        }

        if (call.lowPriority && child.pid !== undefined) {
            try {
                setPriorityFn(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
            } catch {
                /* the process may already be gone, or the OS refused: run at normal priority */
            }
        }

        const killTree = (): void => {
            try {
                const taskkill = process.platform === "win32" ? system32Exe("taskkill") : null
                if (taskkill && child.pid) {
                    // The CLI can leave children; take the whole tree (tunnel.ts pattern).
                    // An unhandled 'error' (AV blocking taskkill) would be fatal in main.
                    spawnFn(taskkill, ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => {})
                } else {
                    child.kill("SIGKILL")
                }
            } catch {
                /* already gone */
            }
        }

        function onAbort(): void {
            if (done) return
            killTree()
            finish({ ok: false, reason: "cancelled", detail: "cancelled" })
        }
        call.signal.addEventListener("abort", onAbort, { once: true })

        timer = setTimeout(() => {
            if (done) return
            killTree()
            finish({ ok: false, reason: "timeout", detail: `no result after ${Math.round(call.timeoutMs / 1000)}s` })
        }, call.timeoutMs)

        child.stdout?.on("data", (b: Buffer | string) => {
            if (overflow) return
            const buf = typeof b === "string" ? Buffer.from(b) : b
            stdoutBytes += buf.length
            if (stdoutBytes > MAX_STDOUT) {
                overflow = true
                killTree()
                finish({ ok: false, reason: "envelope", detail: "claude's output exceeded 2 MB" })
                return
            }
            outChunks.push(buf)
        })
        child.stderr?.on("data", (b: Buffer | string) => {
            const buf = typeof b === "string" ? Buffer.from(b) : b
            errTail = Buffer.concat([errTail, buf]).subarray(-STDERR_TAIL)
        })
        child.on("error", (err: Error) => {
            finish({ ok: false, reason: "exit", detail: `could not run claude: ${err.message}` })
        })
        child.on("close", (code: number | null) => {
            if (done) return
            const stderr = errTail.toString("utf8")
            const env = readEnvelope(Buffer.concat(outChunks).toString("utf8"))
            if (env.ok) return finish(env)
            // A failed run still prints a JSON envelope for auth errors; keep its reason.
            if (env.reason === "auth") return finish(env)
            if (code !== 0 && code !== null) {
                return finish({ ok: false, reason: "exit", detail: `exit ${code}: ${stderr.trim() || env.detail}` })
            }
            finish(env.reason === "envelope" && stderr.trim() ? { ...env, detail: `${env.detail}: ${stderr.trim()}` } : env)
        })

        // The prompt is a keystroke-equivalent into an agent: stdin only, then close.
        // EPIPE if the child dies early is reported via 'close'/'error', not thrown.
        child.stdin?.on("error", () => {})
        child.stdin?.end(call.user)
    })
}

/**
 * The target an npm cmd-shim launches, relative to the shim's folder, or null
 * when the text is not a shim this recognises. Pure.
 *
 * npm writes `claude.cmd` / `claude.ps1` with the target quoted after the
 * shim's own folder: `"%dp0%\<target>" %*` (older shims: `%~dp0`) and
 * `"$basedir/<target>" $args`. A node bin's shim names node first
 * (`"%_prog%"`, `"$basedir/node$exe"`), which is skipped. Only a `.js` /
 * `.cjs` / `.mjs` entry or an `.exe` is accepted, and never a path with a
 * `..` segment: anything else is not something to start without a shell.
 */
export function parseNpmShim(text: string, kind: "cmd" | "ps1"): string | null {
    const re = kind === "cmd" ? /"%(?:dp0%|~dp0)[\\/]([^"%]+)"\s+%\*/g : /"\$basedir[\\/]([^"$]+)"\s+\$args/g
    let target: string | null = null
    for (const m of text.matchAll(re)) target = m[1]
    if (!target) return null
    if (target.split(/[\\/]/).includes("..")) return null
    return /\.(?:c|m)?js$|\.exe$/i.test(target) ? target : null
}

/** What resolveShim needs from the machine; injectable so a test can use fixture text. */
export interface ShimDeps {
    readFile(p: string): Promise<string>
    exists(p: string): boolean
    /** node.exe on PATH, or null. */
    findNode(): Promise<string | null>
}

/**
 * Turn an npm shim into a shell-free launch: an `.exe` target runs directly;
 * a JS entry runs under the node.exe next to the shim (npm's own preference)
 * or the one on PATH. Null when the shim can't be read or parsed, the target
 * doesn't exist, or there is no node.exe.
 */
export async function resolveShim(shimPath: string, deps: ShimDeps): Promise<ClaudeLaunch | null> {
    let text: string
    try {
        text = await deps.readFile(shimPath)
    } catch {
        return null
    }
    const target = parseNpmShim(text, /\.ps1$/i.test(shimPath) ? "ps1" : "cmd")
    if (!target) return null
    const dir = dirname(shimPath)
    const entry = join(dir, target)
    if (!deps.exists(entry)) return null
    if (/\.exe$/i.test(entry)) return { cmd: entry, args: [] }
    const local = join(dir, "node.exe")
    const node = deps.exists(local) ? local : await deps.findNode()
    return node ? { cmd: node, args: [entry] } : null
}

/**
 * Find claude and say how to start it without a shell. The native installer's
 * `.exe` is launched as is. An npm install (`.cmd` / `.ps1` shim) is resolved
 * to node + its JS entry, because launching the shim itself would need a shell
 * and put our argv through cmd.exe quoting. A shim that can't be resolved is
 * `unsupported`, not `missing`: claude IS on the user's PATH.
 */
export async function resolveClaude(): Promise<ClaudeLookup> {
    const env = await shellEnv()
    const which = { path: env?.path ?? null, pathext: env?.pathext }
    const r = await probeCommand("claude", which)
    if (r.state !== "found" || !r.resolved) return { state: "missing" }
    if (/\.exe$/i.test(r.resolved)) return { state: "found", launch: { cmd: r.resolved, args: [] } }
    if (!/\.(?:cmd|ps1)$/i.test(r.resolved)) return { state: "unsupported" }
    const launch = await resolveShim(r.resolved, {
        readFile: (p) => readFile(p, "utf8"),
        exists: existsSync,
        findNode: async () => {
            const n = await probeCommand("node", which)
            return n.state === "found" && n.resolved && /\.exe$/i.test(n.resolved) ? n.resolved : null
        }
    })
    return launch ? { state: "found", launch } : { state: "unsupported" }
}
