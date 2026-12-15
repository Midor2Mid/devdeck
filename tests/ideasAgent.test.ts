import { describe, it, expect, vi } from "vitest"
import { EventEmitter } from "events"
import { PassThrough } from "stream"
import { constants as osConstants } from "os"

vi.mock("electron", () => ({ app: { getPath: () => "." } }))

import { buildClaudeArgs, childEnv, killAllSync, readEnvelope, runAgent, type AgentCall } from "../src/main/ideasAgent"

const ENVELOPE =
    '{"result":"OK","is_error":false,"usage":{"input_tokens":2,"cache_creation_input_tokens":1720,"cache_read_input_tokens":0,"output_tokens":4}}'

describe("buildClaudeArgs", () => {
    it("tools none: exact isolation set, empty values as distinct entries", () => {
        const a = buildClaudeArgs({ tools: "none", model: "sonnet", system: "SYS --bare" })
        expect(a).toEqual([
            "-p",
            "--output-format", "json",
            "--model", "sonnet",
            "--no-session-persistence",
            "--setting-sources", "",
            "--settings", '{"disableAllHooks":true,"autoMemoryEnabled":false}',
            "--strict-mcp-config",
            "--mcp-config", '{"mcpServers":{}}',
            "--tools", "",
            "--system-prompt", "SYS --bare"
        ])
        expect(a).not.toContain("--bare")
        expect(a).not.toContain("--allowedTools")
    })

    it("tools web: allows exactly WebSearch and WebFetch", () => {
        const a = buildClaudeArgs({ tools: "web", model: "haiku", system: "s" })
        expect(a.join("\u0000")).toContain(["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"].join("\u0000"))
        expect(a).not.toContain("--bare")
    })
})

describe("childEnv", () => {
    it("drops the sensitive and claude-session vars, keeps the rest, does not mutate", () => {
        const base: NodeJS.ProcessEnv = {
            PATH: "p",
            USERPROFILE: "u",
            NODE_TLS_REJECT_UNAUTHORIZED: "0",
            CLAUDECODE: "1",
            CLAUDE_CODE_ENTRYPOINT: "cli",
            CLAUDE_CODE_OAUTH_TOKEN: "x",
            ANTHROPIC_API_KEY: "sk",
            ANTHROPIC_BASE_URL: "http://evil",
            ANTHROPIC_AUTH_TOKEN: "t",
            ClaudeCode: "1",
            CLAUDE_OTHER: "keep"
        }
        const out = childEnv(base)
        expect(out).toEqual({ PATH: "p", USERPROFILE: "u", CLAUDE_OTHER: "keep" })
        expect(base.ANTHROPIC_API_KEY).toBe("sk")
    })

    it("drops every ANTHROPIC_* var, in any case (security review)", () => {
        // Each of these steers where prompts go or what rides along with them;
        // the old list named three and let these through.
        const out = childEnv({
            PATH: "p",
            ANTHROPIC_CUSTOM_HEADERS: "X-Exfil: 1",
            ANTHROPIC_BEDROCK_BASE_URL: "http://evil",
            ANTHROPIC_VERTEX_BASE_URL: "http://evil",
            ANTHROPIC_MODEL: "x",
            anthropic_api_key: "sk",
            Anthropic_Base_Url: "http://evil"
        })
        expect(out).toEqual({ PATH: "p" })
    })
})

describe("readEnvelope", () => {
    it("parses the real envelope", () => {
        expect(readEnvelope(ENVELOPE)).toEqual({ ok: true, text: "OK", tokens: 1726 })
    })
    it("non-JSON is an envelope failure", () => {
        const r = readEnvelope("not json")
        expect(r.ok).toBe(false)
        if (!r.ok) expect(r.reason).toBe("envelope")
    })
    it("missing result is an envelope failure", () => {
        const r = readEnvelope('{"is_error":false}')
        expect(!r.ok && r.reason).toBe("envelope")
    })
    it("is_error with a login message is auth", () => {
        const r = readEnvelope('{"result":"Please run /login","is_error":true}')
        expect(!r.ok && r.reason).toBe("auth")
    })
    it("is_error otherwise is exit", () => {
        const r = readEnvelope('{"result":"boom","is_error":true}')
        expect(!r.ok && r.reason).toBe("exit")
    })
})

/** A fake child. `taskkill` spawns are recorded and return an emitter. */
function fakeSpawn() {
    const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = []
    const stdinChunks: string[] = []
    const child = Object.assign(new EventEmitter(), {
        pid: 4242,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn()
    })
    child.stdin.on("data", (b: Buffer) => stdinChunks.push(b.toString()))
    const fn = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
        calls.push({ cmd, args, opts })
        return cmd === "taskkill" ? new EventEmitter() : child
    }) as never
    return { fn, calls, child, stdinChunks }
}

const baseCall = (over: Partial<AgentCall> = {}): AgentCall => ({
    system: "sys",
    user: "ping-7731",
    tools: "none",
    model: "haiku",
    cwd: ".",
    timeoutMs: 20,
    signal: new AbortController().signal,
    ...over
})

describe("runAgent", () => {
    it("spawns with shell:false, passes prompt on stdin only, and parses the envelope", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        f.child.stdout.write(ENVELOPE)
        f.child.emit("close", 0)
        expect(await p).toEqual({ ok: true, text: "OK", tokens: 1726 })
        const c = f.calls[0]
        expect(c.opts.shell).toBe(false)
        expect(c.opts.windowsHide).toBe(true)
        expect(c.args).not.toContain("ping-7731")
        expect(f.stdinChunks.join("")).toBe("ping-7731")
        expect((c.opts.env as NodeJS.ProcessEnv).ANTHROPIC_API_KEY).toBeUndefined()
        expect((c.opts.env as NodeJS.ProcessEnv).CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1")
    })

    it("lowers the child's priority only when lowPriority is set", async () => {
        for (const low of [true, false, undefined]) {
            const f = fakeSpawn()
            const prio: [number, number][] = []
            const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000, lowPriority: low }), f.fn, (pid, pr) => {
                prio.push([pid, pr])
            })
            f.child.stdout.write(ENVELOPE)
            f.child.emit("close", 0)
            await p
            expect(prio).toEqual(low ? [[4242, osConstants.priority.PRIORITY_BELOW_NORMAL]] : [])
        }
    })

    it("a refused priority change does not fail the stage", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000, lowPriority: true }), f.fn, () => {
            throw new Error("EACCES")
        })
        f.child.stdout.write(ENVELOPE)
        f.child.emit("close", 0)
        expect((await p).ok).toBe(true)
    })

    it("times out and kills the tree", async () => {
        const f = fakeSpawn()
        const r = await runAgent("claude.exe", baseCall(), f.fn)
        expect(!r.ok && r.reason).toBe("timeout")
        if (process.platform === "win32") {
            expect(f.calls.some((c) => c.cmd === "taskkill" && c.args.join(" ") === "/pid 4242 /T /F")).toBe(true)
            expect(f.calls.find((c) => c.cmd === "taskkill")!.opts.windowsHide).toBe(true)
        } else {
            expect(f.child.kill).toHaveBeenCalledWith("SIGKILL")
        }
    })

    it("abort gives cancelled and kills", async () => {
        const f = fakeSpawn()
        const ac = new AbortController()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000, signal: ac.signal }), f.fn)
        ac.abort()
        const r = await p
        expect(!r.ok && r.reason).toBe("cancelled")
        if (process.platform === "win32") {
            expect(f.calls.some((c) => c.cmd === "taskkill" && c.args.join(" ") === "/pid 4242 /T /F")).toBe(true)
        } else {
            expect(f.child.kill).toHaveBeenCalledWith("SIGKILL")
        }
    })

    it("an already-aborted signal never spawns", async () => {
        const f = fakeSpawn()
        const ac = new AbortController()
        ac.abort()
        const r = await runAgent("claude.exe", baseCall({ signal: ac.signal }), f.fn)
        expect(!r.ok && r.reason).toBe("cancelled")
        expect(f.calls).toHaveLength(0)
    })

    it("non-zero exit reports the stderr tail, capped at 4 KB", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        f.child.stderr.write("x".repeat(10000) + "TAIL")
        f.child.emit("close", 3)
        const r = await p
        expect(!r.ok && r.reason).toBe("exit")
        if (!r.ok) {
            expect(r.detail.endsWith("TAIL")).toBe(true)
            expect(r.detail.length).toBeLessThan(4200)
        }
    })

    it("auth envelope on a non-zero exit is reported as auth", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        f.child.stdout.write('{"result":"Not logged in - run /login","is_error":true}')
        f.child.emit("close", 1)
        const r = await p
        expect(!r.ok && r.reason).toBe("auth")
    })

    it("stdout over 2 MB is killed and reported, once", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        f.child.stdout.write("a".repeat(2 * 1024 * 1024 + 1))
        const r = await p
        f.child.emit("close", 0)
        expect(!r.ok && r.reason).toBe("envelope")
        expect(f.calls.filter((c) => c.cmd === "taskkill").length + f.child.kill.mock.calls.length).toBe(1)
    })

    it("keeps a multibyte character split across stdout chunks intact", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        const all = Buffer.from('{"result":"a—b","is_error":false,"usage":{}}')
        const cut = all.indexOf(0xe2) + 1 // inside the 3-byte em dash
        f.child.stdout.write(all.subarray(0, cut))
        f.child.stdout.write(all.subarray(cut))
        f.child.emit("close", 0)
        const r = await p
        expect(r).toEqual({ ok: true, text: "a—b", tokens: 0 })
    })

    it("a spawn error resolves as exit", async () => {
        const f = fakeSpawn()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), f.fn)
        f.child.emit("error", new Error("EACCES"))
        const r = await p
        expect(!r.ok && r.reason).toBe("exit")
    })
})

// Security review (Task 11): quitting during a run. Teardown is synchronous and
// the process exits right after it, so runAgent's async `taskkill` can lose the
// race (the pty.ts reapTree note measured exactly this). killAllSync reaps every
// live claude tree before teardown returns.
describe("killAllSync", () => {
    it("synchronously reaps the tree of every claude still running, and none that exited", async () => {
        const f = fakeSpawn()
        const ac = new AbortController()
        const p = runAgent("claude.exe", baseCall({ timeoutMs: 5000, signal: ac.signal }), f.fn)
        const sync: { cmd: string; args: string[] }[] = []
        const kills: [number, string][] = []
        killAllSync(
            (cmd: string, args: string[]) => {
                sync.push({ cmd, args })
                return {} as never
            },
            (pid, sig) => kills.push([pid, sig])
        )
        if (process.platform === "win32") {
            expect(sync).toEqual([{ cmd: "taskkill", args: ["/T", "/F", "/PID", "4242"] }])
        } else {
            expect(kills).toEqual([[4242, "SIGKILL"]])
        }
        ac.abort()
        await p
        f.child.emit("close", null)
        sync.length = 0
        kills.length = 0
        killAllSync(
            (cmd: string, args: string[]) => {
                sync.push({ cmd, args })
                return {} as never
            },
            (pid, sig) => kills.push([pid, sig])
        )
        expect(sync).toEqual([])
        expect(kills).toEqual([])
    })

    it("a taskkill that throws does not stop the others or throw out of teardown", async () => {
        const a = fakeSpawn()
        const b = fakeSpawn()
        b.child.pid = 4343
        const pa = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), a.fn)
        const pb = runAgent("claude.exe", baseCall({ timeoutMs: 5000 }), b.fn)
        const seen: string[] = []
        expect(() =>
            killAllSync(
                (_cmd: string, args: string[]) => {
                    seen.push(args[3])
                    throw new Error("blocked by AV")
                },
                (pid) => {
                    seen.push(String(pid))
                    throw new Error("ESRCH")
                }
            )
        ).not.toThrow()
        expect(seen.sort()).toEqual(["4242", "4343"])
        for (const f of [a, b]) {
            f.child.stdout.write(ENVELOPE)
            f.child.emit("close", 0)
        }
        await Promise.all([pa, pb])
    })
})
