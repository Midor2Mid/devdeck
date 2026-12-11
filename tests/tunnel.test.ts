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
        if (!files.has(p)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" })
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
    noteConnection,
    __resetForTest,
    PRIVACY_CHECK_MS,
    isDevtunnelTask,
    allowsAnonymous,
    stop
} from "../src/main/tunnel"
import { join } from "path"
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
            if (args[0] === "access" && args[1] === "list") return { stdout: '{"accessControlEntries":[]}' }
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

// ---------------------------------------------------------------------------
// Security regression (2026-12-11 attack pass on "Remote anywhere").
//
// A model of the devtunnel service's documented semantics (`devtunnel access
// reset --help`, `port create --help`): access entries live on the tunnel AND
// on each port; `access reset <id>` resets the tunnel's, `access reset <id> -p N`
// resets port N's; deleting a port drops its entries; `port create` on an
// existing port fails with "already exists" and changes nothing; a port
// created without --host-header/--origin-header rewrites both to localhost.
// The assertion is taken at the moment `host` is spawned: whatever DevDeck
// did before that, the port the phone will reach must be private and must
// pass Host/Origin through unchanged.
// ---------------------------------------------------------------------------
describe("starting the tunnel - a tunnel loosened outside DevDeck", () => {
    interface FakePort { anonymous: boolean; hostHeader: string; originHeader: string }
    let tunnelAnonymous: boolean
    let ports: Map<number, FakePort>
    let atHost: { tunnelAnonymous: boolean; port?: FakePort } | null

    const optVal = (args: string[], flag: string): string | undefined => {
        const i = args.indexOf(flag)
        return i >= 0 ? args[i + 1] : undefined
    }

    beforeEach(() => {
        calls.length = 0
        files.clear()
        __resetForTest()
        tunnelAnonymous = false
        ports = new Map()
        atHost = null
        answers = (args) => {
            if (args[0] === "user") return { stdout: "Logged in as octocat using GitHub.\n" }
            if (args[0] === "show") return { stdout: "Tunnel ID : abc123.asse\n" }
            if (args[0] === "access" && args[1] === "reset") {
                const p = optVal(args, "-p")
                if (p) {
                    const port = ports.get(Number(p))
                    if (port) port.anonymous = false
                } else tunnelAnonymous = false
                return {}
            }
            if (args[0] === "access" && args[1] === "list") {
                const port = ports.get(Number(optVal(args, "-p")))
                const open = tunnelAnonymous || !!port?.anonymous
                return { stdout: JSON.stringify({ accessControlEntries: open ? [{ type: "Anonymous", scopes: ["connect"] }] : [] }) }
            }
            if (args[0] === "port" && args[1] === "delete") {
                ports.delete(Number(optVal(args, "-p")))
                return {}
            }
            if (args[0] === "port" && args[1] === "create") {
                const n = Number(optVal(args, "-p"))
                if (ports.has(n)) return { err: new Error("exit 1"), stderr: "Tunnel port already exists." }
                ports.set(n, {
                    anonymous: false,
                    hostHeader: optVal(args, "--host-header") ?? "localhost",
                    originHeader: optVal(args, "--origin-header") ?? "localhost"
                })
                return {}
            }
            return {}
        }
    })

    // The service state once `host` was spawned. start() does nothing after
    // the spawn, so the state after it resolves is the state at that instant.
    const snapshot = (): void => {
        atHost = calls.some((c) => c[0] === "host")
            ? { tunnelAnonymous, port: ports.get(7420) }
            : null
    }

    it("a port-level anonymous entry does not survive into hosting", async () => {
        // The user (or anything running as them with the cached devtunnel
        // login) once ran: devtunnel access create abc123.asse -p 7420 --anonymous
        files.set(join("/userData", "tunnel.json"), JSON.stringify({ tunnelId: "abc123.asse", port: 7420 }))
        ports.set(7420, { anonymous: true, hostHeader: "unchanged", originHeader: "unchanged" })
        await start(7420)
        snapshot()
        // Either it refused to host, or what it hosts is private.
        expect(atHost).not.toBeNull()
        expect(atHost!.port?.anonymous).toBe(false)
    })

    it("an existing port with rewritten Host/Origin is not hosted as-is ('already exists' is not 'fine')", async () => {
        // tunnel.json lost its port (writeSaved swallows a failed write, or the
        // file was damaged), while the tunnel still has port 7420 created with
        // the CLI defaults - Host -> localhost, Origin -> http(s)://localhost.
        // With both rewritten, originOk("https://localhost", "localhost") holds
        // for EVERY page on the phone: the CSWSH check becomes a no-op.
        files.set(join("/userData", "tunnel.json"), JSON.stringify({ tunnelId: "abc123.asse" }))
        ports.set(7420, { anonymous: false, hostHeader: "localhost", originHeader: "localhost" })
        await start(7420)
        snapshot()
        expect(atHost).not.toBeNull()
        expect(atHost!.port?.hostHeader).toBe("unchanged")
        expect(atHost!.port?.originHeader).toBe("unchanged")
    })
})

describe("tunnel.json - an unreadable file is not an empty one", () => {
    beforeEach(() => {
        files.clear()
        __resetForTest()
    })

    it("a transient read failure while counting a connection does not erase the tunnel id", () => {
        const store = join("/userData", "tunnel.json")
        files.set(store, JSON.stringify({ tunnelId: "abc123.asse", port: 7420 }))
        // The file is there but locked for this one read (AV scanner, a
        // concurrent writer): readFileSync throws EBUSY, not ENOENT.
        const real = files.get.bind(files)
        let busy = true
        files.get = ((k: string) => {
            if (busy && k === store) {
                busy = false
                throw Object.assign(new Error("EBUSY"), { code: "EBUSY" })
            }
            return real(k)
        }) as typeof files.get
        try {
            noteConnection(1000)
        } finally {
            files.get = real as typeof files.get
        }
        expect(JSON.parse(files.get(store)!).tunnelId).toBe("abc123.asse")
    })
})

describe("the privacy watchdog while hosting", () => {
    beforeEach(() => {
        calls.length = 0
        files.clear()
        __resetForTest()
    })

    const signedIn = (list: () => { err?: Error | null; stdout?: string }) => (args: string[]) => {
        if (args[0] === "user") return { stdout: "Logged in as octocat using GitHub.\n" }
        if (args[0] === "create") return { stdout: '{"tunnel":{"tunnelId":"abc123.asse"}}' }
        if (args[0] === "access" && args[1] === "list") return list()
        return {}
    }

    it("takes the tunnel down when anonymous access appears while it is up", async () => {
        vi.useFakeTimers()
        try {
            let listOut = '{"accessControlEntries":[]}'
            answers = signedIn(() => ({ stdout: listOut }))
            await start(7420)
            hostOutput.push?.("Connect via browser: https://abc123-7420.asse.devtunnels.ms\n")
            expect(getStatus().phase).toBe("up")
            listOut = '{"accessControlEntries":[{"type":"Anonymous","subjects":[],"scopes":["connect"]}]}'
            await vi.advanceTimersByTimeAsync(PRIVACY_CHECK_MS)
            expect(getStatus().phase).toBe("down")
            expect(getStatus().error).toMatch(/anonymous/i)
        } finally {
            vi.useRealTimers()
        }
    })

    it("takes it down after two failed checks, but not one", async () => {
        vi.useFakeTimers()
        try {
            let fail = false
            answers = signedIn(() => (fail ? { err: new Error("x") } : { stdout: '{"accessControlEntries":[]}' }))
            await start(7420)
            hostOutput.push?.("Connect via browser: https://abc123-7420.asse.devtunnels.ms\n")
            fail = true
            await vi.advanceTimersByTimeAsync(PRIVACY_CHECK_MS)
            expect(getStatus().phase).toBe("up")
            await vi.advanceTimersByTimeAsync(PRIVACY_CHECK_MS)
            expect(getStatus().phase).toBe("down")
        } finally {
            vi.useRealTimers()
        }
    })
})

describe("an orphaned host from a crashed run", () => {
    it("recognises only devtunnel.exe in tasklist output (PIDs are reused)", () => {
        expect(isDevtunnelTask('"devtunnel.exe","4242","Console","1","52,000 K"')).toBe(true)
        expect(isDevtunnelTask('"chrome.exe","4242","Console","1","52,000 K"')).toBe(false)
        expect(isDevtunnelTask("INFO: No tasks are running which match the specified criteria.")).toBe(false)
    })

    it("records the host's PID while hosting and clears it on stop", async () => {
        calls.length = 0
        files.clear()
        __resetForTest()
        answers = (args) => {
            if (args[0] === "user") return { stdout: "Logged in as octocat using GitHub.\n" }
            if (args[0] === "create") return { stdout: '{"tunnel":{"tunnelId":"abc123.asse"}}' }
            if (args[0] === "access" && args[1] === "list") return { stdout: '{"accessControlEntries":[]}' }
            return {}
        }
        await start(7420)
        const store = join("/userData", "tunnel.json")
        expect(JSON.parse(files.get(store)!).hostPid).toBe(1234)
        stop()
        expect(JSON.parse(files.get(store)!).hostPid).toBeUndefined()
    })
})

describe("reading access entries", () => {
    it("finds an anonymous allow, ignores an anonymous deny, and calls unreadable output unknown", () => {
        expect(allowsAnonymous('{"accessControlEntries":[{"type":"Anonymous","scopes":["connect"]}]}')).toBe(true)
        expect(allowsAnonymous('{"accessControlEntries":[{"type":"Anonymous","isDeny":true}]}')).toBe(false)
        expect(allowsAnonymous('Listing...\n{"accessControlEntries":[]}')).toBe(false)
        expect(allowsAnonymous("Anonymous access: none")).toBeNull()
    })
})

describe("privacy check edge cases from the re-review", () => {
    it("tolerates a banner before or after the JSON, and still reads it", () => {
        expect(allowsAnonymous('[warn] update available {v2}\n{"accessControlEntries":[]}\nBye')).toBe(false)
        expect(allowsAnonymous('Hello {user}\n{"accessControlEntries":[{"type":"Anonymous"}]}')).toBe(true)
    })

    it("catches a tunnel-wide anonymous entry, not only the port's", async () => {
        calls.length = 0
        files.clear()
        __resetForTest()
        answers = (args) => {
            if (args[0] === "user") return { stdout: "Logged in as octocat using GitHub.\n" }
            if (args[0] === "create") return { stdout: '{"tunnel":{"tunnelId":"abc123.asse"}}' }
            if (args[0] === "access" && args[1] === "list") {
                const tunnelWide = !args.includes("-p")
                return { stdout: JSON.stringify({ accessControlEntries: tunnelWide ? [{ type: "Anonymous" }] : [] }) }
            }
            return {}
        }
        await start(7420)
        expect(getStatus().phase).toBe("down")
        expect(calls.some((c) => c[0] === "host")).toBe(false)
    })
})

// Captured from devtunnel 1.0.2214 against the live service on 2026-12-12.
describe("real devtunnel output (fixtures)", () => {
    const create = `{
  "tunnel": {
    "tunnelId": "swift-book-js5dgth.asse",
    "hostConnections": 0,
    "description": "DevDeck probe",
    "hostRequestHeader": "unchanged",
    "originRequestHeader": "unchanged",
    "accessControl": []
  }
}`
    it("reads the id from create --json", () => {
        expect(parseTunnelId(create)).toBe("swift-book-js5dgth.asse")
    })

    it("reads a private and an anonymous access list", () => {
        expect(allowsAnonymous('{\n  "accessControlEntries": []\n}')).toBe(false)
        const open = `{
  "accessControlEntries": [
    {
      "type": "Anonymous",
      "subjects": [],
      "scopes": [
        "connect"
      ]
    }
  ]
}`
        expect(allowsAnonymous(open)).toBe(true)
    })

    it("reads the signed-in account", () => {
        expect(parseUserShow("Logged in as octocat using GitHub.\n")).toBe("octocat using GitHub")
    })
})
