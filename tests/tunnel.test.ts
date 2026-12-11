import { describe, it, expect, vi, beforeEach } from "vitest"

// The process boundary: every devtunnel invocation is recorded and answered
// from `answers`. Everything above it (the lifecycle in main/tunnel.ts) is real.
const calls: string[][] = []
let answers: (args: string[]) => { err?: Error | null; stdout?: string; stderr?: string } = () => ({})
const hostOutput: { push?: (s: string) => void } = {}
vi.mock("child_process", () => ({
    execFile: (_cmd: string, args: string[], _opts: unknown, cb: Function) => {
        calls.push(args)
        const a = answers(args)
        cb(a.err ?? null, a.stdout ?? "", a.stderr ?? "")
    },
    spawn: (_cmd: string, args: string[]) => {
        calls.push(args)
        const handlers: Record<string, Function[]> = {}
        const on = (ev: string, fn: Function) => ((handlers[ev] ??= []).push(fn), proc)
        const proc = {
            pid: 1234,
            stdout: { on: (_e: string, fn: Function) => (hostOutput.push = (s) => fn(Buffer.from(s))) },
            stderr: { on: () => undefined },
            on,
            kill: () => undefined
        }
        return proc
    }
}))
const files = new Map<string, string>()
vi.mock("fs", () => ({
    existsSync: () => false,
    readFileSync: (p: string) => {
        if (!files.has(p)) throw new Error("ENOENT")
        return files.get(p)
    },
    writeFileSync: (p: string, d: string) => void files.set(p, d)
}))
vi.mock("electron", () => ({ app: { getPath: () => "/userData" } }))

import {
    parseUserShow,
    parseTunnelId,
    pickForwardUrl,
    safeTunnelId,
    start,
    getStatus,
    __resetForTest
} from "../src/main/tunnel"
import { chooseBind } from "../src/main/guards"
import { deriveRemoteBindView } from "../src/renderer/src/remoteBindView"

describe("devtunnel output parsing", () => {
    it("reads the signed-in account, and none when signed out", () => {
        expect(parseUserShow("Logged in as octocat using GitHub.\n")).toBe("octocat using GitHub")
        expect(parseUserShow("Not logged in.\n")).toBeNull()
    })

    it("finds the tunnel id in JSON at any depth, or in the text form", () => {
        expect(parseTunnelId('{"tunnel":{"tunnelId":"abc123.asse","ports":[]}}')).toBe("abc123.asse")
        expect(parseTunnelId("Tunnel ID             : xyz789.usw2\n")).toBe("xyz789.usw2")
        expect(parseTunnelId("garbage")).toBeNull()
    })

    it("accepts only a devtunnels.ms https URL for exactly our port", () => {
        const out = [
            "Hosting port: 7420",
            "Connect via browser: https://abc123-7420.asse.devtunnels.ms, https://abc123.asse.devtunnels.ms:7420",
            "Inspect network activity: https://abc123-7420-inspect.asse.devtunnels.ms"
        ].join("\n")
        expect(pickForwardUrl(out, 7420)).toBe("https://abc123-7420.asse.devtunnels.ms")
        expect(pickForwardUrl("https://evil.example/abc-7420.devtunnels.ms", 7420)).toBeNull()
        expect(pickForwardUrl(out, 9999)).toBeNull()
    })

    it("refuses tunnel ids that could smuggle arguments", () => {
        expect(safeTunnelId("abc123.asse")).toBe(true)
        expect(safeTunnelId("--allow-anonymous")).toBe(false)
        expect(safeTunnelId("a b")).toBe(false)
    })
})

describe("the tunnel bind", () => {
    it("binds loopback only, so Anywhere never also exposes the Wi-Fi", () => {
        expect(chooseBind("tunnel", { tailscale: ["100.64.0.1"], lan: ["192.168.1.5"] })).toEqual({
            ok: true,
            host: "127.0.0.1"
        })
    })

    it("is neither 'Tailscale only' nor unencrypted LAN in the Settings view", () => {
        const v = deriveRemoteBindView({ boundHost: "127.0.0.1", tailscale: [] }, "tunnel", false)
        expect(v).toMatchObject({ viaTunnel: true, onTailnet: false, unencryptedLan: false })
    })
})

describe("starting the tunnel", () => {
    beforeEach(() => {
        calls.length = 0
        files.clear()
        __resetForTest()
        answers = (args) => {
            if (args[0] === "user") return { stdout: "Logged in as octocat using GitHub.\n" }
            if (args[0] === "create") return { stdout: '{"tunnel":{"tunnelId":"abc123.asse"}}' }
            return {}
        }
    })

    it("creates a private tunnel with Host/Origin unchanged, resets access, and never allows anonymous", async () => {
        await start(7420)
        const flat = calls.map((c) => c.join(" "))
        expect(flat.some((c) => c.includes("--allow-anonymous") || / -a( |$)/.test(c))).toBe(false)
        const create = calls.find((c) => c[0] === "create")!
        expect(create).toEqual(expect.arrayContaining(["--host-header", "unchanged", "--origin-header", "unchanged"]))
        expect(flat).toContain("access reset abc123.asse")
        const port = calls.find((c) => c[0] === "port" && c[1] === "create")!
        expect(port).toEqual(expect.arrayContaining(["-p", "7420", "--origin-header", "unchanged"]))
        expect(flat).toContain("host abc123.asse")
    })

    it("goes up only when the host prints our port's URL", async () => {
        await start(7420)
        expect(getStatus().phase).toBe("starting")
        hostOutput.push?.("Connect via browser: https://abc123-7420.asse.devtunnels.ms\n")
        expect(getStatus()).toMatchObject({ phase: "up", url: "https://abc123-7420.asse.devtunnels.ms" })
    })

    it("does not start when signed out, and says so", async () => {
        answers = (args) => (args[0] === "user" ? { stdout: "Not logged in.\n" } : {})
        await start(7420)
        expect(getStatus().phase).toBe("signed-out")
        expect(calls.some((c) => c[0] === "host" || c[0] === "create")).toBe(false)
    })

    it("refuses to host when privacy can't be confirmed", async () => {
        const base = answers
        answers = (args) => (args[0] === "access" ? { err: new Error("x"), stderr: "forbidden" } : base(args))
        await start(7420)
        expect(getStatus().phase).toBe("down")
        expect(calls.some((c) => c[0] === "host")).toBe(false)
    })
})
