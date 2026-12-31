import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { WebSocket } from "ws"
import { rmSync } from "fs"
import type { RemoteSession } from "../src/main/server"

// Same temp-userData + no-DPAPI setup as tests/devices.test.ts, since server.ts
// pulls in devices.ts (which needs `app`/`safeStorage`).
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mkdtempSync } = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tmpdir } = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { join } = require("path")
    // `tails` is what the stubbed pty hands the decision registry - see the
    // pty mock below and the Task 5 block at the bottom of this file.
    return {
        dir: mkdtempSync(join(tmpdir(), "server-remote-")),
        tails: {} as Record<string, string>,
        // Every byte the server sent to a pty. The choice handler's whole point
        // is that most refusals write nothing, and a no-op mock cannot show that.
        writes: [] as { id: string; data: string }[],
        /** Every path handed to readFileSync, for the F-2 asset test. */
        reads: [] as string[],
        /** The grid each stubbed pty is at; resizePty moves it and announces it, like the real one. */
        projects: [] as { id: string; name: string; path: string }[],
        sizes: {} as Record<string, { cols: number; rows: number }>,
        resizes: [] as { id: string; cols: number; rows: number }[],
        dead: [] as string[],
        /** What the stubbed pty has kept, and what it would replay (kept minus the still-batched tail). */
        buffers: {} as Record<string, string>,
        replays: {} as Record<string, string>,
        /** What the agent-liveness probe answers. */
        alive: true as boolean
    }
})

// F-2 needs to count the actual disk reads behind /xterm.js, and node's `fs`
// namespace refuses `vi.spyOn` ("Cannot redefine property: readFileSync"), so
// the count is taken with a pass-through module mock instead. Everything else
// in `fs` is the real thing.
vi.mock("fs", async (orig) => {
    const actual = await orig<typeof import("fs")>()
    const readFileSync = ((...args: Parameters<typeof actual.readFileSync>) => {
        h.reads.push(String(args[0]))
        return actual.readFileSync(...args)
    }) as typeof actual.readFileSync
    return { ...actual, readFileSync, default: { ...actual, readFileSync } }
})

vi.mock("electron", () => ({
    app: { getPath: () => h.dir },
    safeStorage: { isEncryptionAvailable: () => false }
}))

// Native/heavy modules server.ts imports but this file has no interest in
// exercising.
vi.mock("../src/main/pty", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { EventEmitter } = require("events")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createHash } = require("crypto")
    // Not `require`: this one is TypeScript source, so it has to go through
    // vitest's own resolver.
    const { lastLines } =
        await vi.importActual<typeof import("../src/shared/tail")>("../src/shared/tail")
    const ptyEvents = new EventEmitter()
    return {
        ptyEvents,
        sizeOf: (id: string) => h.sizes[id] ?? null,
        hasSession: (id: string) => h.sizes[id] !== undefined || h.dead.includes(id),
        isPasting: () => false,
        // Deliberately different per id, so a server that replays getBuffer
        // instead of replayOf is caught (see "replays the buffer minus...").
        getBuffer: (id: string) => h.buffers[id] ?? "",
        replayOf: (id: string) => h.replays[id] ?? "",
        writePty: (id: string, data: string) => {
            h.writes.push({ id, data })
        },
        resizePty: (id: string, cols: number, rows: number) => {
            if (!h.sizes[id]) return
            h.sizes[id] = { cols, rows }
            h.resizes.push({ id, cols, rows })
            ptyEvents.emit("resize", { id, cols, rows })
        },
        // decisions.ts reads the screen through these two. Both run the fixture
        // through the REAL `lastLines` and honour `n`, because production's
        // getTail does: it trims each line, drops blank ones and keeps the last
        // n. A mock that hashed the raw fixture would compute a digest
        // production never computes, and every "did the screen move on?" test
        // would then pass against a normalization that does not exist.
        getTail: (id: string, n: number) => lastLines(h.tails[id] ?? "", n),
        tailDigest: (id: string, n: number) =>
            createHash("sha256").update(lastLines(h.tails[id] ?? "", n)).digest("hex"),
        tailWindow: (id: string) => ({ text: h.tails[id] ?? "", end: (h.tails[id] ?? "").length })
    }
})
// The agent-liveness probe forks node-pty's console helper and runs tasklist;
// here it answers whatever the test says.
vi.mock("../src/main/agentAlive", () => ({ agentAlive: async (): Promise<"alive" | "gone"> => (h.alive ? "alive" : "gone") }))
vi.mock("../src/main/projects", () => ({
    listProjects: () => ({ projects: h.projects, activeId: null })
}))
// The bind decision isn't what this file is about, and every non-"tailscale"
// outcome of the real chooseBind is "0.0.0.0" - binding every interface would
// risk a Windows Firewall prompt in a plain test run. Force loopback; every
// other guard (tokenOk, isExpired, the cookie and origin checks) keeps its real
// behaviour, so the auth path under test is genuine.
vi.mock("../src/main/guards", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../src/main/guards")>()
    return { ...actual, chooseBind: () => ({ ok: true, host: "127.0.0.1" }) }
})

const { start, stop, closeDeviceSockets, isRunning, boundAddress } = await import("../src/main/server")
const { ptyEvents: stubEvents } = await import("../src/main/pty")
const { pairingToken, revokeDevice, listDevices, __resetCacheForTest } =
    await import("../src/main/devices")
const { refreshDecision, clearDecision, forgetDecisions } = await import("../src/main/decisions")
const { PAIR_HTML, PAIR_CSP, PAIR_SCRIPT_SOURCE } = await import("../src/main/pairPage")

const PORT = 18732
const base = `http://127.0.0.1:${PORT}`
// Mutable so a test can decide what main is reporting; reset in beforeEach.
let sessions: RemoteSession[] = []
const deps = { getSessions: () => sessions, requestNewSession: () => {} }

async function waitForListen(): Promise<void> {
    const deadline = Date.now() + 3000
    for (;;) {
        try {
            await fetch(`${base}/xterm.js`)
            return
        } catch {
            if (Date.now() > deadline) throw new Error("test server never started listening")
            await new Promise((r) => setTimeout(r, 20))
        }
    }
}

/** Pull the devdeck_device cookie's value out of a Set-Cookie header. */
function deviceTokenFrom(setCookie: string | null): string {
    const m = (setCookie ?? "").match(/devdeck_device=([^;]+)/)
    return m ? decodeURIComponent(m[1]) : ""
}

/** Connect a raw WebSocket, resolving on a real open and rejecting on any refusal.
 *  The rejection error carries the HTTP status of the refused upgrade so callers
 *  can assert it's specifically a 401, not merely "some failure". */
function connectWs(headers: Record<string, string> = {}, query = ""): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws${query}`, { headers })
        ws.once("open", () => resolve(ws))
        ws.once("unexpected-response", (_req, res) => {
            ws.terminate()
            const err = new Error(`upgrade rejected: ${res.statusCode}`) as Error & {
                statusCode?: number
            }
            err.statusCode = res.statusCode
            reject(err)
        })
        ws.once("error", (err) => reject(err))
    })
}

beforeEach(async () => {
    try {
        rmSync(`${h.dir}/remote-devices.json`)
    } catch {
        /* nothing to remove yet */
    }
    // devices.ts (I4) caches its store/decrypted tokens in memory; the file
    // delete above does nothing to that cache on its own.
    __resetCacheForTest()
    sessions = []
    await start({ port: PORT, bind: "lan", deviceTtlDays: 30, tls: false }, deps)
    await waitForListen()
})

afterEach(() => {
    stop()
})

describe("remote server - cookie auth (Task 4)", () => {
    it("enrols on the pairing token over HTTP and sets an HttpOnly, SameSite=Strict device cookie", async () => {
        const res = await fetch(`${base}/?token=${pairingToken()}`)
        expect(res.status).toBe(200)
        const setCookie = res.headers.get("set-cookie")
        expect(setCookie).toBeTruthy()
        expect(setCookie).toMatch(/devdeck_device=/)
        expect(setCookie).toMatch(/HttpOnly/)
        expect(setCookie).toMatch(/SameSite=Strict/)
    })

    it("the WebSocket accepts a device token presented ONLY as a cookie - no ?token= anywhere", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        expect(token).toBeTruthy()

        // No query string at all on the WS URL - the cookie is the sole credential.
        const ws = await connectWs({ Cookie: `devdeck_device=${token}` })
        expect(ws.readyState).toBe(WebSocket.OPEN)
        ws.close()
    })

    it("rejects a WebSocket with neither a cookie nor a ?token=", async () => {
        await expect(connectWs()).rejects.toMatchObject({ statusCode: 401 })
    })

    it("allowEnroll:false - a WebSocket presenting the pairing token as ?token= is refused, not enrolled", async () => {
        await expect(
            connectWs({}, `?token=${encodeURIComponent(pairingToken())}`)
        ).rejects.toMatchObject({ statusCode: 401 })
    })

    it("a reload with a stale/unknown device cookie 401s rather than being silently accepted", async () => {
        const res = await fetch(`${base}/`, { headers: { Cookie: "devdeck_device=not-a-real-token" } })
        expect(res.status).toBe(401)
    })

    it("the cookie takes precedence over a stale ?token= query pairing token on the HTTP path", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))

        // A garbage query token alongside a valid cookie must not be able to
        // knock a valid session back to "unauthorized" - cookie wins.
        const res = await fetch(`${base}/?token=garbage`, {
            headers: { Cookie: `devdeck_device=${token}` }
        })
        expect(res.status).toBe(200)
    })

    // B-1 full matrix: a VALID cookie alongside a VALID pairing token must
    // still return early on the cookie and never touch the pairing branch -
    // the previous "cookie wins" test used a garbage query token, which would
    // still pass even if the code fell through and minted a duplicate device
    // on every single page load.
    it("a valid cookie short-circuits even a valid pairing token - no duplicate device is minted", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        expect(listDevices(30)).toHaveLength(1)

        const res = await fetch(`${base}/?token=${pairingToken()}`, {
            headers: { Cookie: `devdeck_device=${token}` }
        })
        expect(res.status).toBe(200)
        expect(deviceTokenFrom(res.headers.get("set-cookie"))).toBe(token)
        expect(listDevices(30)).toHaveLength(1)
    })

    // Low: an unauthenticated cross-site request (no cookie at all - e.g. an
    // <img src=...> from a malicious page, which SameSite=Strict already
    // keeps the real cookie off) must not be able to force-clear a victim's
    // valid device cookie just by getting a 401 back.
    it("a 401 with no cookie presented does not emit a cookie-clearing Set-Cookie", async () => {
        const res = await fetch(`${base}/`)
        expect(res.status).toBe(401)
        expect(res.headers.get("set-cookie")).toBeNull()
    })

    // B-1: precedence must be decided on auth OUTCOME, not merely on the
    // cookie having a value - a dead cookie (idle-expired or revoked) must
    // not shadow a fresh pairing token, or a re-scanned QR code 401s forever.
    it("a revoked (dead) cookie does not shadow a fresh pairing ?token= - the request still re-pairs", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const deadToken = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const paired = listDevices(30)
        expect(paired).toHaveLength(1)
        revokeDevice(paired[0].id)

        const res = await fetch(`${base}/?token=${pairingToken()}`, {
            headers: { Cookie: `devdeck_device=${deadToken}` }
        })
        expect(res.status).toBe(200)
        const newToken = deviceTokenFrom(res.headers.get("set-cookie"))
        expect(newToken).toBeTruthy()
        expect(newToken).not.toBe(deadToken)
    })

    // B-1: the 401 itself must clear whatever dead cookie was just presented,
    // since the page's JS never runs on a 401 to clear it any other way.
    it("a 401 clears the presented device cookie (Max-Age=0)", async () => {
        const res = await fetch(`${base}/`, { headers: { Cookie: "devdeck_device=not-a-real-token" } })
        expect(res.status).toBe(401)
        const setCookie = res.headers.get("set-cookie")
        expect(setCookie).toMatch(/devdeck_device=;/)
        expect(setCookie).toMatch(/Max-Age=0/)
    })

    // B-2: the cookie's own lifetime must slide forward with real use, not
    // expire on a fixed schedule from first enrolment while the server-side
    // idle check (which does slide) would have kept the device alive.
    it("re-issues the cookie on every authenticated load, not only a fresh enrolment", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))

        const again = await fetch(`${base}/`, { headers: { Cookie: `devdeck_device=${token}` } })
        expect(again.status).toBe(200)
        const setCookie = again.headers.get("set-cookie")
        expect(setCookie).toBeTruthy()
        expect(deviceTokenFrom(setCookie)).toBe(token)
    })

    // Defense in depth: the credential is ambient now, so a cross-site Origin
    // on the WS upgrade must be refused even with a valid cookie attached.
    it("rejects a WebSocket upgrade whose Origin doesn't match this server's host", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        // 403 (Forbidden), not 401: this is the Origin defense-in-depth check,
        // a distinct rejection from the auth-failure path below - it never
        // even reaches authFor(), so it must not be conflated with a 401.
        await expect(
            connectWs({ Cookie: `devdeck_device=${token}`, Origin: "http://evil.example" })
        ).rejects.toMatchObject({ statusCode: 403 })
    })

    it("accepts a WebSocket upgrade whose Origin matches this server's host", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const ws = await connectWs({
            Cookie: `devdeck_device=${token}`,
            Origin: `http://127.0.0.1:${PORT}`
        })
        expect(ws.readyState).toBe(WebSocket.OPEN)
        ws.close()
    })
})

describe("revoke closes the live socket (C1)", () => {
    // The bug this closes: auth is checked once, at upgrade. Deleting the
    // device's record on its own does nothing to a socket that already
    // passed that check - a revoked (stolen/ex-collaborator) device kept
    // full terminal reach for as long as it held the connection open, while
    // its row had already vanished from the panel. `devices:revoke`'s IPC
    // handler now calls `closeDeviceSockets` right after the store write;
    // this exercises that pairing directly (index.ts's handler is a
    // one-line, untested wrapper around exactly this).
    it("closeDeviceSockets terminates a revoked device's open WebSocket", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const [paired] = listDevices(30)
        expect(paired).toBeTruthy()

        const ws = await connectWs({ Cookie: `devdeck_device=${token}` })
        expect(ws.readyState).toBe(WebSocket.OPEN)

        const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()))
        revokeDevice(paired.id)
        closeDeviceSockets(paired.id)
        await closed
        expect(ws.readyState).toBe(WebSocket.CLOSED)
    })

    it("leaves other devices' live sockets alone", async () => {
        const enrolA = await fetch(`${base}/?token=${pairingToken()}`)
        const tokenA = deviceTokenFrom(enrolA.headers.get("set-cookie"))
        const enrolB = await fetch(`${base}/?token=${pairingToken()}`)
        const tokenB = deviceTokenFrom(enrolB.headers.get("set-cookie"))
        const [a, b] = listDevices(30)
        expect(a && b).toBeTruthy()

        const wsA = await connectWs({ Cookie: `devdeck_device=${tokenA}` })
        const wsB = await connectWs({ Cookie: `devdeck_device=${tokenB}` })

        const closedA = new Promise<void>((resolve) => wsA.once("close", () => resolve()))
        revokeDevice(a.id)
        closeDeviceSockets(a.id)
        await closedA

        expect(wsA.readyState).toBe(WebSocket.CLOSED)
        expect(wsB.readyState).toBe(WebSocket.OPEN)
        wsB.close()
    })
})

describe("remote server - the auth path is rate-limited (remedy 15)", () => {
    it("stops answering guesses from a client that keeps failing, over the real HTTP path", async () => {
        // The unit test in tests/devices.test.ts proves the throttle; this one
        // proves server.ts actually hands it the peer address, which is the
        // half a devices.ts-only test cannot see. Every request here comes
        // from 127.0.0.1, so it is one bucket by construction.
        for (let i = 0; i < 6; i++) {
            const res = await fetch(`${base}/?token=wrong-${i}`)
            expect(res.status).toBe(401)
        }

        // The pairing token is genuine: only the refusal window can turn this
        // into a 401.
        const refused = await fetch(`${base}/?token=${pairingToken()}`)
        expect(refused.status).toBe(401)

        // And the same request succeeds the moment the window is cleared -
        // which is what rules out "the token was wrong all along".
        __resetCacheForTest()
        const allowed = await fetch(`${base}/?token=${pairingToken()}`)
        expect(allowed.status).toBe(200)
    })

    it("charges one failed REQUEST once, even when it presents two dead credentials", async () => {
        // authFor tries the cookie and then ?token=. Counting both halved the
        // free budget for exactly the case the fallback exists to serve: a
        // browser holding a revoked device cookie, which then loads a page,
        // its assets and a WebSocket, and would be refused while holding a
        // freshly scanned, entirely valid pairing token.
        for (let i = 0; i < 4; i++) {
            const res = await fetch(`${base}/?token=wrong-${i}`, {
                headers: { Cookie: `devdeck_device=dead-${i}` }
            })
            expect(res.status).toBe(401)
        }
        // Four requests, four charges - under the free budget. With both
        // credentials counted this would be eight, and this would 401.
        const allowed = await fetch(`${base}/?token=${pairingToken()}`)
        expect(allowed.status).toBe(200)
    })

    it("does not charge a request that carries no credential at all", async () => {
        // An anonymous GET is not a guess. Ten of them must not spend the
        // budget a real device needs.
        for (let i = 0; i < 10; i++) expect((await fetch(`${base}/`)).status).toBe(401)
        expect((await fetch(`${base}/?token=${pairingToken()}`)).status).toBe(200)
    })

    it("refuses the WebSocket upgrade too, not just HTTP", async () => {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        expect(token).toBeTruthy()

        for (let i = 0; i < 6; i++) {
            await expect(
                connectWs({ Cookie: `devdeck_device=wrong-${i}` })
            ).rejects.toMatchObject({ statusCode: 401 })
        }
        await expect(connectWs({ Cookie: `devdeck_device=${token}` })).rejects.toMatchObject({
            statusCode: 401
        })
    })
})

describe("the pending decision rides the session broadcast (Task 5)", () => {
    // A real Claude Code permission prompt, shaped exactly as `getTail` would
    // hand it over: a question, a pointed "1. Yes", and an "(esc)" reject.
    const PROMPT_TAIL = [
        "Do you want to proceed?",
        "❯ 1. Yes",
        "  2. No, and tell Claude what to do differently (esc)"
    ].join("\n")

    function agentSession(termId: string): RemoteSession {
        return {
            termId,
            projectId: "p1",
            projectName: "DevDeck",
            projectPath: "D:/devdeck",
            tabName: "claude",
            badge: "AI",
            isAgent: true,
            status: "attention"
        }
    }

    /** The next `{t}` frame the server pushes down `ws`. */
    function nextMessage(ws: WebSocket, t: string): Promise<{ sessions: RemoteSession[] }> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no "${t}" frame arrived`)), 3000)
            ws.on("message", (raw) => {
                const msg = JSON.parse(raw.toString())
                if (msg.t !== t) return
                clearTimeout(timer)
                resolve(msg)
            })
        })
    }

    /** Pair a device, then read back the session the server broadcasts for
     *  `termId` - the literal bytes a phone receives, not an internal object. */
    async function remoteSessionFor(termId: string): Promise<RemoteSession | undefined> {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const ws = await connectWs({ Cookie: `devdeck_device=${token}` })
        try {
            const frame = nextMessage(ws, "sessions")
            // The server pushes a session list on connect; asking again makes
            // the test independent of whether that first frame beat the listener.
            ws.send(JSON.stringify({ t: "list" }))
            return (await frame).sessions.find((s) => s.termId === termId)
        } finally {
            ws.close()
        }
    }

    afterEach(() => {
        forgetDecisions("t1")
        forgetDecisions("t2")
        h.tails = {}
    })

    it("carries a pending decision on the session broadcast", async () => {
        sessions = [agentSession("t1")]
        h.tails["t1"] = PROMPT_TAIL
        expect(refreshDecision("t1", "attention", true)).toBeTruthy()

        const s = await remoteSessionFor("t1")
        expect(s?.pending).toEqual({
            id: expect.stringMatching(/^dec:t1:/),
            kind: "menu",
            question: "Do you want to proceed?",
            tail: expect.stringContaining("❯ 1. Yes"),
            options: [
                { label: "Approve", send: "1" },
                { label: "Deny", send: "\x1b" }
            ]
        })
    })

    it("omits pending entirely when there is nothing to answer", async () => {
        sessions = [agentSession("t2")]
        // No tail, so the registry mints nothing.
        expect(refreshDecision("t2", "attention", true)).toBeNull()

        const s = await remoteSessionFor("t2")
        expect(s).toBeTruthy()
        // Not merely undefined: an explicit `null` on the wire would make the
        // client's `if (s.pending)` guard the only thing standing between a
        // phone and a card it cannot answer.
        expect(s).not.toHaveProperty("pending")
    })
})

describe("the client page carries the decision card (Task 7)", () => {
    // The page is a string by construction and there is no DOM harness for it,
    // so these assert the load-bearing pieces are still in the served HTML. What
    // they guard is a deletion: the wire and the handler already have real tests
    // above, and without a card none of that is reachable from a phone.
    async function page(): Promise<string> {
        const res = await fetch(`${base}/?token=${pairingToken()}`)
        expect(res.status).toBe(200)
        return res.text()
    }

    it("serves the card container and its render pass", async () => {
        const html = await page()
        expect(html).toContain('<div id="decision"></div>')
        expect(html).toContain("function renderDecision()")
    })

    it("shows the raw screen beside the parsed question, both escaped", async () => {
        const html = await page()
        // The question is the string an agent controls; the tail is what lets a
        // human notice it lying. Both go through esc().
        expect(html).toContain("esc(p.question)")
        expect(html).toContain("esc(p.tail)")
    })

    it("answers with a token the server minted, never a composed string", async () => {
        const html = await page()
        expect(html).toContain("t:'choice'")
        expect(html).toContain("decisionId:p.id")
        // Two assertions rather than one, because the single expression this
        // used to look for -- `p.options[Number(...)].send` inline in the
        // sendMsg call -- had to be split: the tap handler now reads the option
        // BEFORE it re-renders the card, and the re-render detaches the very
        // button whose `data-i` the old form read afterwards. The property this
        // test exists to pin is unchanged and still fully covered: the token
        // comes out of `p.options`, which is main's own record, and is never a
        // string this page composed.
        expect(html).toContain("var opt=p.options[Number(b.getAttribute('data-i'))]")
        expect(html).toContain("send:opt.send")
    })

    it("guards the second tap and reports a refusal in the server's words", async () => {
        const html = await page()
        expect(html).toContain("if(submitting) return;")
        expect(html).toContain("choice:res")
        expect(html).toContain("m.reason")
    })

    it("flags a session that wants an answer in the list", async () => {
        const html = await page()
        expect(html).toContain("NEEDS YOU")
    })
})

describe("answering a prompt from a phone (Task 6)", () => {
    // The handler that writes to a live pty. Task 6 shipped without tests; what
    // each of these pins is not the reply text but whether a keystroke reached
    // the terminal, because that is the part that cannot be taken back.
    const PROMPT_TAIL = [
        "Do you want to proceed?",
        "❯ 1. Yes",
        "  2. No, and tell Claude what to do differently (esc)"
    ].join("\n")

    function agentSession(termId: string): RemoteSession {
        return {
            termId,
            projectId: "p1",
            projectName: "DevDeck",
            projectPath: "D:/devdeck",
            tabName: "claude",
            badge: "AI",
            isAgent: true,
            status: "attention"
        }
    }

    /** A paired socket, attached to `termId`, with the minted decision's id. */
    async function paired(termId: string): Promise<{ ws: WebSocket; decisionId: string }> {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const ws = await connectWs({ Cookie: `devdeck_device=${token}` })
        ws.send(JSON.stringify({ t: "attach", id: termId }))
        const d = refreshDecision(termId, "attention", true)
        if (!d) throw new Error("no decision was minted for the fixture")
        return { ws, decisionId: d.id }
    }

    /** The next `choice:res` frame, or a rejection if none arrives. */
    function choiceRes(ws: WebSocket): Promise<{ outcome: string; reason?: string }> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no "choice:res" frame')), 3000)
            ws.on("message", (raw) => {
                const msg = JSON.parse(raw.toString())
                if (msg.t !== "choice:res") return
                clearTimeout(timer)
                resolve(msg)
            })
        })
    }

    beforeEach(() => {
        sessions = [agentSession("t1")]
        h.tails["t1"] = PROMPT_TAIL
        h.writes = []
    })

    afterEach(() => {
        forgetDecisions("t1")
        h.tails = {}
        h.writes = []
    })

    it("writes the recorded token to the owning pty and says so", async () => {
        const { ws, decisionId } = await paired("t1")
        const res = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))

        expect((await res).outcome).toBe("accepted")
        expect(h.writes).toEqual([{ id: "t1", data: "1" }])
        ws.close()
    })

    it("refuses once the screen has moved on, and writes NOTHING", async () => {
        // The failure this whole design exists to prevent: the card describes a
        // prompt the terminal has already left, and the digit lands in whatever
        // the agent asked next.
        const { ws, decisionId } = await paired("t1")
        h.tails["t1"] = "the agent moved on and asked something else entirely"

        const res = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))

        const r = await res
        expect(r.outcome).toBe("rejected")
        expect(r.reason).toContain("moved on")
        expect(h.writes).toEqual([])
        ws.close()
    })

    it("spends a decision exactly once - a second tap writes nothing more", async () => {
        const { ws, decisionId } = await paired("t1")
        const first = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))
        expect((await first).outcome).toBe("accepted")

        const second = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))
        const r = await second
        expect(r.outcome).not.toBe("accepted")
        expect(r.reason).toContain("Already answered")
        expect(h.writes).toHaveLength(1)
        ws.close()
    })

    it("refuses a send string the client made up, however plausible", async () => {
        const { ws, decisionId } = await paired("t1")
        const res = choiceRes(ws)
        // "y\r" is a perfectly reasonable guess at an approval, and is exactly
        // what must never reach a pty: only main's own recorded tokens do.
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "y\r" }))

        const r = await res
        expect(r.outcome).toBe("rejected")
        expect(r.reason).toContain("not one of the offered answers")
        expect(h.writes).toEqual([])
        ws.close()
    })

    it("refuses an unknown decision id", async () => {
        const { ws } = await paired("t1")
        const res = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId: "dec:t1:nope", send: "1" }))

        const r = await res
        expect(r.outcome).toBe("unknown")
        expect(h.writes).toEqual([])
        ws.close()
    })

    it("refuses a tap from a socket that never opened the session", async () => {
        const { decisionId } = await paired("t1")
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        const other = await connectWs({ Cookie: `devdeck_device=${token}` })

        const res = choiceRes(other)
        other.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))

        const r = await res
        expect(r.outcome).toBe("rejected")
        expect(r.reason).toContain("Not attached")
        expect(h.writes).toEqual([])
        other.close()
    })

    it("refuses when the named session is not the one the decision belongs to", async () => {
        const { ws, decisionId } = await paired("t1")
        ws.send(JSON.stringify({ t: "attach", id: "t9" }))
        const res = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t9", decisionId, send: "1" }))

        const r = await res
        expect(r.outcome).toBe("rejected")
        expect(r.reason).toContain("different session")
        expect(h.writes).toEqual([])
        ws.close()
    })

    it("drops the card on every paired device once the prompt is spent", async () => {
        const { ws, decisionId } = await paired("t1")
        const res = choiceRes(ws)
        ws.send(JSON.stringify({ t: "choice", id: "t1", decisionId, send: "1" }))
        await res

        // The broadcast that follows an accepted answer is what clears the card
        // without the phone deciding anything for itself.
        const after = await new Promise<RemoteSession[]>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("no sessions frame")), 3000)
            ws.on("message", (raw) => {
                const msg = JSON.parse(raw.toString())
                if (msg.t !== "sessions") return
                clearTimeout(timer)
                resolve(msg.sessions)
            })
            ws.send(JSON.stringify({ t: "list" }))
        })
        expect(after.find((s) => s.termId === "t1")).not.toHaveProperty("pending")
        ws.close()
    })
})

/**
 * F-2. `/xterm.js` and `/xterm.css` are the two paths served ABOVE `authFor`,
 * so anyone who can open a TCP socket to this port can request them with no
 * token, no cookie and no device record - and each request used to re-read
 * 488,663 bytes from disk synchronously: 3.45 ms of blocked event loop per
 * request, measured, on the single thread that relays every PTY byte, answers
 * every filesystem and git IPC call, and runs `authenticate()`. ~290 rps is a
 * fully stalled main process. `devices.ts`'s failure throttle exists precisely
 * because `authenticate()` was "attacker-paced, on the same thread that drives
 * the UI"; this path was an order of magnitude more expensive per request and
 * sat IN FRONT of that throttle.
 *
 * Two things are pinned here, and the first is a decision rather than a bug:
 * the assets stay unauthenticated (a phone that cannot fetch them cannot
 * render, and they are third-party library files carrying nothing of the
 * user's), and the per-request cost of that decision is bounded - read once
 * per process, and answerable with a 304.
 */
describe("remote server - the unauthenticated static assets (F-2)", () => {
    it("serves both assets with no credential at all - the deliberate half", async () => {
        for (const path of ["/xterm.js", "/xterm.css"]) {
            const res = await fetch(`${base}${path}`)
            expect(res.status, path).toBe(200)
            expect((await res.text()).length, path).toBeGreaterThan(1000)
        }
        // The contrast that makes the above a decision and not an oversight:
        // every other path on this server refuses an anonymous request.
        expect((await fetch(`${base}/`)).status).toBe(401)
    })

    it("reads each asset from disk ONCE, however many times it is requested", async () => {
        // The assertion is on the syscall, not on elapsed time: a timing
        // assertion would be flaky on a loaded runner, and the syscall is what
        // the fix actually removes.
        h.reads.length = 0
        for (let i = 0; i < 12; i++) {
            expect((await fetch(`${base}/xterm.js`)).status).toBe(200)
            expect((await fetch(`${base}/xterm.css`)).status).toBe(200)
        }
        // At most one read per file, and in practice zero: the cache is
        // per-process and `waitForListen` in beforeEach has already fetched
        // /xterm.js. Against the pre-fix code this same loop records 24 reads
        // of 488,663 bytes.
        expect(h.reads.filter((f) => f.includes("xterm"))).toHaveLength(0)
    })

    it("answers a repeat request 304 from its ETag, so a real client fetches once", async () => {
        const first = await fetch(`${base}/xterm.js`)
        const etag = first.headers.get("etag")
        expect(etag).toBeTruthy()
        // no-cache = "revalidate before use", not "do not store". These URLs
        // carry no version, so pinning them would strand a phone on a stale
        // xterm.js after a DevDeck upgrade.
        expect(first.headers.get("cache-control")).toBe("no-cache")
        const again = await fetch(`${base}/xterm.js`, { headers: { "If-None-Match": etag ?? "" } })
        expect(again.status).toBe(304)
        expect((await again.text()).length).toBe(0)
    })
})

describe("a phone mirrors the host's terminal size instead of imposing its own", () => {
    async function device(): Promise<WebSocket> {
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const token = deviceTokenFrom(enrol.headers.get("set-cookie"))
        return connectWs({ Cookie: `devdeck_device=${token}` })
    }

    /** Collect frames of type `t` as they arrive. */
    function frames(ws: WebSocket, t: string): Record<string, unknown>[] {
        const got: Record<string, unknown>[] = []
        ws.on("message", (raw) => {
            const m = JSON.parse(raw.toString())
            if (m.t === t) got.push(m)
        })
        return got
    }

    async function until(cond: () => boolean): Promise<void> {
        const deadline = Date.now() + 2000
        while (!cond()) {
            if (Date.now() > deadline) throw new Error("condition never held")
            await new Promise((r) => setTimeout(r, 10))
        }
    }

    beforeEach(() => {
        h.sizes = { t1: { cols: 160, rows: 40 } }
        h.resizes = []
    })

    it("tells the phone the host's grid on attach, before the replay", async () => {
        const ws = await device()
        const order: string[] = []
        ws.on("message", (raw) => order.push(JSON.parse(raw.toString()).t))
        const sizes = frames(ws, "size")
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        await until(() => order.includes("data"))
        expect(sizes[0]).toMatchObject({ id: "t1", cols: 160, rows: 40 })
        expect(order.indexOf("size")).toBeLessThan(order.indexOf("data"))
        // Attaching resizes nothing: the desktop pane is left alone.
        expect(h.resizes).toEqual([])
        ws.close()
    })

    it("sends the grid with the first output when the phone attached before the pty existed", async () => {
        delete h.sizes.t1
        const ws = await device()
        const order: string[] = []
        ws.on("message", (raw) => order.push(JSON.parse(raw.toString()).t))
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        await until(() => order.includes("data"))
        expect(order).not.toContain("size")
        // The pane spawns now.
        h.sizes.t1 = { cols: 120, rows: 30 }
        stubEvents.emit("data", { id: "t1", data: "C:\\>" })
        await until(() => order.filter((t) => t === "data").length === 2)
        expect(order.slice(-2)).toEqual(["size", "data"])
        ws.close()
    })

    it("asks the desktop to start a listed tab that has no process, and says so", async () => {
        const opened: string[] = []
        stop()
        await start(
            { port: PORT, bind: "lan", deviceTtlDays: 30, tls: false },
            { ...deps, requestOpenSession: (id) => opened.push(id) }
        )
        await waitForListen()
        delete h.sizes.t1
        sessions = [{ termId: "t1" } as RemoteSession, { termId: "t2" } as RemoteSession, { termId: "t3" } as RemoteSession]
        h.dead = ["t3"]
        h.sizes.t2 = { cols: 100, rows: 30 }
        const ws = await device()
        const starting = frames(ws, "starting")
        const exits = frames(ws, "exit")
        const order: string[] = []
        ws.on("message", (raw) => order.push(JSON.parse(raw.toString()).t))
        // Unstarted and listed: the desktop is asked to show it.
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        // Live: nothing to start.
        ws.send(JSON.stringify({ t: "attach", id: "t2" }))
        // Not listed by the renderer: never forwarded.
        ws.send(JSON.stringify({ t: "attach", id: "made-up" }))
        // Exited: told so, and the desktop is left alone.
        ws.send(JSON.stringify({ t: "attach", id: "t3" }))
        await until(() => order.filter((t) => t === "data").length === 4)
        await until(() => exits.length === 1)
        expect(opened).toEqual(["t1"])
        expect(starting).toEqual([{ t: "starting", id: "t1" }])
        expect(exits[0]).toMatchObject({ id: "t3" })
        h.dead = []
        ws.close()
    })

    // pty.ts batches live output; the tail still waiting reaches this socket
    // live, right after the replay. Replaying the whole kept buffer would show
    // those bytes twice and out of order.
    it("replays the buffer minus the tail still waiting to go out", async () => {
        h.buffers.t1 = "AB"
        h.replays.t1 = "A"
        const ws = await device()
        const data = frames(ws, "data")
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        await until(() => data.length === 1)
        expect(data[0]).toMatchObject({ id: "t1", data: "A", replay: true })
        h.buffers = {}
        h.replays = {}
        ws.close()
    })

    it("forwards a resize made elsewhere to an attached phone", async () => {
        const ws = await device()
        const sizes = frames(ws, "size")
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        await until(() => sizes.length === 1)
        stubEvents.emit("resize", { id: "t1", cols: 120, rows: 30 })
        await until(() => sizes.length === 2)
        expect(sizes[1]).toMatchObject({ id: "t1", cols: 120, rows: 30 })
        ws.close()
    })

    it("an explicit fit resizes the pty, and detaching puts the desktop size back", async () => {
        const ws = await device()
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 45, rows: 30 }))
        await until(() => h.sizes.t1.cols === 45)
        ws.send(JSON.stringify({ t: "detach", id: "t1" }))
        await until(() => h.sizes.t1.cols === 160)
        expect(h.sizes.t1).toEqual({ cols: 160, rows: 40 })
        ws.close()
    })

    it("a phone that drops off restores the size it fitted", async () => {
        const ws = await device()
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 45, rows: 30 }))
        // A second fit (rotation) must still restore the ORIGINAL size.
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 90, rows: 20 }))
        await until(() => h.sizes.t1.cols === 90)
        ws.terminate()
        await until(() => h.sizes.t1.cols === 160)
        expect(h.sizes.t1).toEqual({ cols: 160, rows: 40 })
    })

    it("does not undo a size the desktop set after the fit", async () => {
        const ws = await device()
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 45, rows: 30 }))
        await until(() => h.sizes.t1.cols === 45)
        // The desktop pane refits itself; that size is newer than the phone's.
        h.sizes.t1 = { cols: 140, rows: 35 }
        ws.send(JSON.stringify({ t: "unfit", id: "t1" }))
        await new Promise((r) => setTimeout(r, 50))
        expect(h.sizes.t1).toEqual({ cols: 140, rows: 35 })
        ws.close()
    })

    it("a second phone's fit still restores the DESKTOP size, not the first phone's", async () => {
        const a = await device()
        const b = await device()
        a.send(JSON.stringify({ t: "attach", id: "t1" }))
        b.send(JSON.stringify({ t: "attach", id: "t1" }))
        a.send(JSON.stringify({ t: "resize", id: "t1", cols: 45, rows: 30 }))
        await until(() => h.sizes.t1.cols === 45)
        b.send(JSON.stringify({ t: "resize", id: "t1", cols: 60, rows: 25 }))
        await until(() => h.sizes.t1.cols === 60)
        b.send(JSON.stringify({ t: "unfit", id: "t1" }))
        await until(() => h.sizes.t1.cols === 160)
        expect(h.sizes.t1).toEqual({ cols: 160, rows: 40 })
        a.close()
        b.close()
    })

    it("ignores a fit with an absurd grid", async () => {
        const ws = await device()
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 100000, rows: 5 }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: "x", rows: 5 }))
        await new Promise((r) => setTimeout(r, 50))
        expect(h.resizes).toEqual([])
        ws.close()
    })

    // The same floor pty.ts enforces (shared/ptyGrid.ts): a fit main would
    // drop must not be recorded as applied either, or the phone's state says
    // a resize happened that did not.
    it("ignores a fit below the pty floor and records nothing", async () => {
        const ws = await device()
        ws.send(JSON.stringify({ t: "attach", id: "t1" }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 2, rows: 30 }))
        ws.send(JSON.stringify({ t: "resize", id: "t1", cols: 80, rows: 1 }))
        await new Promise((r) => setTimeout(r, 50))
        expect(h.resizes).toEqual([])
        // Nothing was fitted, so leaving has nothing to put back.
        h.sizes.t1 = { cols: 2, rows: 30 }
        ws.send(JSON.stringify({ t: "unfit", id: "t1" }))
        await new Promise((r) => setTimeout(r, 50))
        expect(h.resizes).toEqual([])
        ws.close()
    })
})

describe("starting a session from the phone", () => {
    it("asks for a plain shell when the phone says so, and an agent otherwise", async () => {
        const calls: [string, boolean | undefined][] = []
        stop()
        await start(
            { port: PORT, bind: "lan", deviceTtlDays: 30, tls: false },
            { getSessions: () => sessions, requestNewSession: (p, shell) => calls.push([p, shell]) }
        )
        await waitForListen()
        const enrol = await fetch(`${base}/?token=${pairingToken()}`)
        const ws = await connectWs({
            Cookie: `devdeck_device=${deviceTokenFrom(enrol.headers.get("set-cookie"))}`
        })
        h.projects = [{ id: "p1", name: "DevDeck", path: "D:/devdeck" }]
        // An id the project store does not know never reaches the renderer.
        ws.send(JSON.stringify({ t: "new", projectId: "nope", shell: true }))
        ws.send(JSON.stringify({ t: "new", projectId: "p1", shell: true }))
        ws.send(JSON.stringify({ t: "new", projectId: "p1" }))
        const deadline = Date.now() + 2000
        while (calls.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
        expect(calls).toEqual([
            ["p1", true],
            ["p1", false]
        ])
        h.projects = []
        ws.close()
    })
})

describe("the phone page can be installed to the home screen", () => {
    it("links a manifest that is served without credentials", async () => {
        const html = await (await fetch(`${base}/?token=${pairingToken()}`)).text()
        expect(html).toContain('rel="manifest" href="/manifest.webmanifest"')
        const res = await fetch(`${base}/manifest.webmanifest`)
        expect(res.status).toBe(200)
        const m = await res.json()
        expect(m.display).toBe("standalone")
        expect(m.start_url).toBe("/")
        expect((await fetch(`${base}/icon.svg`)).headers.get("content-type")).toBe("image/svg+xml")
    })

    it("serves a page whose script parses - the template-string escaping held", async () => {
        const html = await (await fetch(`${base}/?token=${pairingToken()}`)).text()
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
        expect(scripts).toHaveLength(1)
        expect(() => new Function(scripts[0])).not.toThrow()
    })

    it("re-attaches the open terminal when the socket comes back", async () => {
        // No DOM harness for the page (see the Task 7 block); this guards the
        // deletion of the reconnect re-attach, which is what kept a phone's
        // terminal from silently freezing after every sleep.
        const html = await (await fetch(`${base}/?token=${pairingToken()}`)).text()
        expect(html).toContain("if(attachedId && term){ term.reset(); sendMsg({t:'attach',id:attachedId});")
        expect(html).toContain("sendMsg({t:'unfit',id:attachedId})")
    })
})


// An iOS Home Screen app has its own cookie jar, so its first launch reaches
// "/" with no credential, no address bar and no way to scan the QR code. The
// page route answers with a pairing form instead of bare text; every other
// route keeps the plain 401.
describe("the unauthenticated page route offers pairing (iOS home-screen app)", () => {
    it("answers an uncredentialed GET / with a 401 HTML pairing page and strict headers", async () => {
        const res = await fetch(`${base}/`)
        expect(res.status).toBe(401)
        expect(res.headers.get("content-type")).toMatch(/^text\/html/)
        expect(res.headers.get("cache-control")).toBe("no-store")
        expect(res.headers.get("x-content-type-options")).toBe("nosniff")
        expect(res.headers.get("x-frame-options")).toBe("DENY")
        const csp = res.headers.get("content-security-policy") ?? ""
        expect(csp).toContain("default-src 'none'")
        expect(csp).toContain("frame-ancestors 'none'")
        expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/)
        expect(csp).not.toContain("unsafe-inline")
        expect(res.headers.get("set-cookie")).toBeNull()
        const body = await res.text()
        expect(body).toBe(PAIR_HTML)
        expect(body).toContain("Pair this device")
        expect(body).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
        expect(body).toContain('name="apple-mobile-web-app-capable" content="yes"')
    })

    it("echoes nothing the request supplied - the body is the constant, byte for byte", async () => {
        const probe = "bogus<script>alert(1)</script>"
        const res = await fetch(`${base}/?token=${encodeURIComponent(probe)}&x=${encodeURIComponent("<img onerror=1>")}`, {
            headers: { Cookie: "devdeck_device=evil<b>cookie" }
        })
        expect(res.status).toBe(401)
        const body = await res.text()
        expect(body).toBe(PAIR_HTML)
        expect(body).not.toContain("bogus")
        expect(body).not.toContain("onerror")
        expect(body).not.toContain("evil")
        // The dead cookie that WAS presented is still cleared, as before.
        expect(res.headers.get("set-cookie")).toMatch(/Max-Age=0/)
    })

    it("a locked-out client gets the same page - lockout is not disclosed", async () => {
        for (let i = 0; i < 6; i++) await fetch(`${base}/?token=wrong-${i}`)
        const refused = await fetch(`${base}/?token=${pairingToken()}`)
        expect(refused.status).toBe(401)
        expect(await refused.text()).toBe(PAIR_HTML)
    })

    it("non-page routes keep the plain-text 401", async () => {
        for (const path of ["/ws", "/api/sessions", "/index.html", "/x/"]) {
            const res = await fetch(`${base}${path}`)
            expect(res.status, path).toBe(401)
            expect(res.headers.get("content-type"), path).toBe("text/plain")
            expect(await res.text(), path).toBe("Unauthorized")
        }
        const post = await fetch(`${base}/`, { method: "POST" })
        expect(post.status).toBe(401)
        expect(await post.text()).toBe("Unauthorized")
    })

    it("a valid pairing token from the form's path still pairs", async () => {
        const res = await fetch(`${base}/?token=${encodeURIComponent(pairingToken())}`)
        expect(res.status).toBe(200)
        expect(deviceTokenFrom(res.headers.get("set-cookie"))).toBeTruthy()
        expect(await res.text()).not.toBe(PAIR_HTML)
    })

    it("the CSP hashes are of exactly the inline blocks the page carries", async () => {
        const { createHash } = await import("crypto")
        const hash = (s: string): string =>
            `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`
        const script = PAIR_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""
        const style = PAIR_HTML.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? ""
        expect(script).toBe(PAIR_SCRIPT_SOURCE)
        expect(PAIR_CSP).toContain(`script-src ${hash(script)}`)
        expect(PAIR_CSP).toContain(`style-src ${hash(style)}`)
        // Exactly one inline script and no inline handlers the hash would not cover.
        expect(PAIR_HTML.match(/<script/g)).toHaveLength(1)
        expect(PAIR_HTML).not.toMatch(/\son[a-z]+=/i)
    })

    it("the inline script parses, runs, and extracts the token from a link or a bare token", async () => {
        const vm = await import("vm")
        const listeners: Record<string, (ev: { preventDefault(): void }) => void> = {}
        const assigned: string[] = []
        const input = { value: "", focus: () => {} }
        const err = { hidden: true }
        const ctx = vm.createContext({
            document: {
                getElementById: (id: string) =>
                    id === "pair"
                        ? { addEventListener: (t: string, f: (ev: { preventDefault(): void }) => void) => (listeners[t] = f) }
                        : id === "link"
                          ? input
                          : id === "err"
                            ? err
                            : null
            },
            location: { assign: (u: string) => assigned.push(u) }
        })
        // new vm.Script throws on a syntax error - that is the "parses" check.
        new vm.Script(PAIR_SCRIPT_SOURCE).runInContext(ctx)
        const from = (s: string): string => vm.runInContext(`pairTokenFrom(${JSON.stringify(s)})`, ctx)
        const tok = "ab".repeat(32)
        expect(from(`http://192.168.1.5:7681/?token=${tok}`)).toBe(tok)
        expect(from(`  https://host.ts.net:7681/?token=${tok}&x=1 `)).toBe(tok)
        expect(from(tok)).toBe(tok)
        expect(from(`  ${tok}\n`)).toBe(tok)
        expect(from("http://192.168.1.5:7681/")).toBe("")
        expect(from("")).toBe("")

        input.value = `http://10.0.0.2:7681/?token=${tok}`
        let prevented = false
        listeners.submit({ preventDefault: () => (prevented = true) })
        expect(prevented).toBe(true)
        expect(assigned).toEqual([`/?token=${tok}`])

        input.value = "http://10.0.0.2:7681/"
        listeners.submit({ preventDefault: () => {} })
        expect(assigned).toHaveLength(1)
        expect(err.hidden).toBe(false)
    })
})

describe("a busy port", () => {
    it("rejects start() with a readable reason instead of crashing main", async () => {
        const { createServer } = await import("net")
        const squatter = createServer()
        await new Promise<void>((r) => squatter.listen(PORT + 1, boundAddress() ?? "127.0.0.1", () => r()))
        const uncaught = vi.fn()
        process.on("uncaughtException", uncaught)
        try {
            stop()
            await expect(
                start({ port: PORT + 1, bind: "lan", deviceTtlDays: 30, tls: false }, deps)
            ).rejects.toThrow(/already in use/)
            await new Promise((r) => setTimeout(r, 50))
            expect(isRunning()).toBe(false)
            expect(uncaught).not.toHaveBeenCalled()
        } finally {
            process.off("uncaughtException", uncaught)
            await new Promise((r) => squatter.close(() => r(undefined)))
        }
    })
})

describe("phone key bar", () => {
    it("sends real control bytes, not escape notation as text", async () => {
        const { CLIENT_HTML } = await import("../src/main/remoteClient")
        // Nothing in the markup may carry backslash notation: HTML never decodes it.
        expect(CLIENT_HTML).not.toMatch(/data-k="[^"]*\\/)
        const m = CLIENT_HTML.match(/var KEYS=(\{[\s\S]*?\});/)
        expect(m).not.toBeNull()
        const KEYS = new Function(`return ${m![1]}`)() as Record<string, string>
        expect(KEYS.esc).toBe("\x1b")
        expect(KEYS.tab).toBe("\t")
        expect(KEYS.ctrlc).toBe("\x03")
        expect(KEYS.up).toBe("\x1b[A")
        expect(KEYS.enter).toBe("\r")
        expect(KEYS.pgdn).toBe("\x1b[6~")
        // Every named button has a mapping.
        const named = [...CLIENT_HTML.matchAll(/data-k="([a-z]{2,})"/g)].map((x) => x[1])
        expect(named.length).toBe(12)
        for (const k of named) expect(KEYS[k]).toBeDefined()
    })
})

describe("remote server - Anywhere (bind: tunnel)", () => {
    it("listens on loopback only and marks the device cookie Secure for the https tunnel", async () => {
        stop()
        let counted = 0
        await start(
            { port: PORT, bind: "tunnel", deviceTtlDays: 30, tls: true },
            { ...deps, onTunnelConnection: () => counted++ }
        )
        await waitForListen()
        // tls is ignored: the tunnel reaches this server as plain http on loopback.
        expect(boundAddress()).toBe("127.0.0.1")
        const res = await fetch(`${base}/?token=${pairingToken()}`)
        expect(res.status).toBe(200)
        const setCookie = res.headers.get("set-cookie") ?? ""
        expect(setCookie).toMatch(/^__Host-devdeck_device=/)
        expect(setCookie).toMatch(/Secure/)

        // A device connecting over the tunnel is counted for the experiment.
        const token = decodeURIComponent((setCookie.match(/devdeck_device=([^;]+)/) ?? [])[1] ?? "")
        const ws = await connectWs({ cookie: `__Host-devdeck_device=${encodeURIComponent(token)}` })
        ws.close()
        expect(counted).toBe(1)
    })
})

// Security regression (2026-12-11 attack pass). Through the tunnel every
// request - the owner's phone included - arrives from 127.0.0.1, so the
// per-address failure throttle becomes ONE bucket shared with every local
// process and every web page open on the PC (`<img src="http://127.0.0.1:
// 7420/?token=x">` is charged, cross-origin, no rebinding needed). Charging
// that bucket must not refuse a credential that is actually valid: device
// tokens are 256-bit, so the throttle protects nothing by refusing them, and
// refusing them hands anyone on the PC a permanent off switch for the phone.
describe("remote server - Anywhere: the shared loopback throttle", () => {
    // A fresh TCP connection per request (agent: false). fetch's pooled
    // keep-alive socket can still be answered by the PREVIOUS server after
    // stop()+start() - see the report on this pass - which would test the
    // wrong server.
    const get = async (path: string, cookie?: string): Promise<{ status: number; setCookie: string }> => {
        const http = await import("http")
        return new Promise((ok, fail) => {
            http.get(
                { host: "127.0.0.1", port: PORT, path, agent: false, headers: cookie ? { Cookie: cookie } : {} },
                (r) => {
                    r.resume()
                    ok({ status: r.statusCode ?? 0, setCookie: String(r.headers["set-cookie"] ?? "") })
                }
            ).on("error", fail)
        })
    }

    it("bad guesses from another local client do not lock the paired phone out", async () => {
        stop()
        await start({ port: PORT, bind: "tunnel", deviceTtlDays: 30, tls: false }, deps)
        await waitForListen()
        const enrol = await get(`/?token=${pairingToken()}`)
        expect(enrol.setCookie).toMatch(/^__Host-devdeck_device=/)
        const phone = deviceTokenFrom(enrol.setCookie)
        expect(phone).toBeTruthy()

        // Another process on the PC (or a page in the PC's browser) guesses.
        for (let i = 0; i < 8; i++) expect((await get(`/?token=not-a-token-${i}`)).status).toBe(401)

        // The phone, over the tunnel, from the same 127.0.0.1.
        expect((await get("/", `__Host-devdeck_device=${phone}`)).status).toBe(200)
        const ws = await connectWs({ Cookie: `__Host-devdeck_device=${phone}` })
        expect(ws.readyState).toBe(WebSocket.OPEN)
        ws.close()
    })
})
