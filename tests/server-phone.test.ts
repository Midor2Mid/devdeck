import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { WebSocket } from "ws"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import { join } from "path"
import type { RemoteSession } from "../src/main/server"

// The phone's surface after round 6, driven against a real server on a loopback
// port. Same harness shape as tests/server-remote.test.ts (temp userData, no
// DPAPI, a recording pty stub, loopback bind); its own file and port because
// that one is already past a thousand lines and vitest runs files in parallel.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mkdtempSync } = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tmpdir } = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { join } = require("path")
    return {
        dir: mkdtempSync(join(tmpdir(), "server-phone-")),
        // Every byte the server sent to a pty: "this writes nothing" has to be
        // shown by recording, not by a no-op mock.
        writes: [] as { id: string; data: string }[],
        /** What each stubbed pty's screen ends with, for decisions.ts. */
        tails: {} as Record<string, string>,
        projects: [] as { id: string; name: string; path: string }[]
    }
})

vi.mock("electron", () => ({
    app: { getPath: () => h.dir },
    safeStorage: { isEncryptionAvailable: () => false }
}))
vi.mock("../src/main/pty", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { EventEmitter } = require("events")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createHash } = require("crypto")
    // The real normalisation, as tests/server-remote.test.ts does: a digest
    // production never computes would make "did the screen move?" meaningless.
    const { lastLines } =
        await vi.importActual<typeof import("../src/shared/tail")>("../src/shared/tail")
    return {
        ptyEvents: new EventEmitter(),
        sizeOf: () => null,
        hasSession: () => false,
        isPasting: () => false,
        getBuffer: () => "", replayOf: () => "",
        writePty: (id: string, data: string) => {
            h.writes.push({ id, data })
        },
        resizePty: () => {},
        getTail: (id: string, n: number) => lastLines(h.tails[id] ?? "", n),
        tailDigest: (id: string, n: number) =>
            createHash("sha256").update(lastLines(h.tails[id] ?? "", n)).digest("hex"),
        tailWindow: (id: string) => ({ text: h.tails[id] ?? "", end: (h.tails[id] ?? "").length })
    }
})
vi.mock("../src/main/projects", () => ({
    listProjects: () => ({ projects: h.projects, activeId: null })
}))
// Loopback only: every non-tailscale outcome of the real chooseBind is
// 0.0.0.0, which would risk a firewall prompt in a plain test run.
vi.mock("../src/main/guards", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../src/main/guards")>()
    return { ...actual, chooseBind: () => ({ ok: true, host: "127.0.0.1" }) }
})

const { start, stop, answerNew } = await import("../src/main/server")
const { pairingToken, __resetCacheForTest } = await import("../src/main/devices")
const { refreshDecision, clearDecision, forgetDecisions } = await import("../src/main/decisions")

const PORT = 18736
const base = `http://127.0.0.1:${PORT}`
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

/** A paired device's socket, plus every frame it receives. */
async function device(): Promise<{ ws: WebSocket; got: Record<string, unknown>[] }> {
    const enrol = await fetch(`${base}/?token=${pairingToken()}`)
    const m = (enrol.headers.get("set-cookie") ?? "").match(/devdeck_device=([^;]+)/)
    const token = m ? decodeURIComponent(m[1]) : ""
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: `devdeck_device=${token}` } })
    const got: Record<string, unknown>[] = []
    ws.on("message", (raw) => got.push(JSON.parse(raw.toString())))
    await new Promise<void>((ok, fail) => {
        ws.once("open", () => ok())
        ws.once("error", fail)
    })
    return { ws, got }
}

async function until(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 2000
    while (!cond()) {
        if (Date.now() > deadline) throw new Error("condition never held")
        await new Promise((r) => setTimeout(r, 10))
    }
}

/**
 * Send `msg`, then a `list` the server always answers, and wait for that answer.
 * Messages on one socket are handled in order, so anything `msg` was going to
 * send synchronously has been sent by then. The extra wait covers the one case
 * that was asynchronous (`http` answered after its fetch settled).
 */
async function sendThenSettle(d: { ws: WebSocket; got: Record<string, unknown>[] }, msg: unknown): Promise<void> {
    const before = d.got.filter((f) => f.t === "sessions").length
    d.ws.send(JSON.stringify(msg))
    d.ws.send(JSON.stringify({ t: "list" }))
    await until(() => d.got.filter((f) => f.t === "sessions").length > before)
    await new Promise((r) => setTimeout(r, 150))
}

beforeEach(async () => {
    try {
        rmSync(join(h.dir, "remote-devices.json"))
    } catch {
        /* nothing to remove yet */
    }
    __resetCacheForTest()
    sessions = []
    h.writes = []
    await start({ port: PORT, bind: "lan", deviceTtlDays: 30, tls: false }, deps)
    await waitForListen()
})

afterEach(() => {
    stop()
    h.projects = []
})

// Round 6, item 17. The HTTP tab, saving files and the AI tab's @-mention list
// were the phone's copies of surfaces the desktop had already cut, alive only
// on the server that can be internet-reachable. Each test sends the old message
// exactly as the old page did and asserts the server neither acts nor answers.
describe("the phone's cut surfaces stay cut (item 17)", () => {
    let root = ""
    beforeEach(() => {
        root = join(h.dir, "proj")
        mkdirSync(root, { recursive: true })
        writeFileSync(join(root, "keep.txt"), "original")
        h.projects = [{ id: "p1", name: "Proj", path: root }]
    })

    it("refuses fs:write: the file inside a project is untouched and nothing is said", async () => {
        const d = await device()
        await sendThenSettle(d, { t: "fs:write", path: join(root, "keep.txt"), content: "pwned" })
        await sendThenSettle(d, { t: "fs:write", path: join(root, "new.txt"), content: "pwned" })
        expect(readFileSync(join(root, "keep.txt"), "utf8")).toBe("original")
        expect(existsSync(join(root, "new.txt"))).toBe(false)
        expect(d.got.some((f) => f.t === "fs:write")).toBe(false)
        expect(h.writes).toEqual([])
        d.ws.close()
    })

    it("refuses http: no relayed request, no reply", async () => {
        // A listener on loopback stands in for "somewhere the phone must not
        // reach". The old relay was guarded against exactly this; now there is
        // no relay to guard, and the test proves the request never leaves.
        let hits = 0
        const { createServer } = await import("http")
        const target = createServer((_q, r) => {
            hits++
            r.end("ok")
        })
        await new Promise<void>((ok) => target.listen(0, "127.0.0.1", () => ok()))
        const port = (target.address() as { port: number }).port
        try {
            const d = await device()
            await sendThenSettle(d, { t: "http", req: { method: "GET", url: `http://127.0.0.1:${port}/` } })
            expect(hits).toBe(0)
            expect(d.got.some((f) => f.t === "http:res")).toBe(false)
            d.ws.close()
        } finally {
            target.close()
        }
    })

    it("refuses fs:files: the project's file list is not handed out", async () => {
        const d = await device()
        await sendThenSettle(d, { t: "fs:files", root })
        expect(d.got.some((f) => f.t === "fs:files")).toBe(false)
        d.ws.close()
    })

    it("still reads a file inside a project (the Files view stays, read-only)", async () => {
        const d = await device()
        d.ws.send(JSON.stringify({ t: "fs:read", path: join(root, "keep.txt") }))
        await until(() => d.got.some((f) => f.t === "fs:read"))
        expect(d.got.find((f) => f.t === "fs:read")).toMatchObject({ content: "original" })
        d.ws.close()
    })

    it("serves a page with no HTTP tab, no AI tab and no Save", async () => {
        const html = await (await fetch(`${base}/?token=${pairingToken()}`)).text()
        expect(html).not.toContain('data-v="http"')
        expect(html).not.toContain('data-v="ai"')
        expect(html).not.toContain("fs:write")
        expect(html).not.toContain("fs:files")
        expect(html).not.toContain("t:'http'")
        expect(html).not.toContain('id="f-save"')
        // The viewer is read-only, so the phone's keyboard cannot suggest otherwise.
        expect(html).toContain('<textarea id="f-content" readonly')
        // What remains: the session list and the read-only Files view.
        expect(html).toContain('data-v="list"')
        expect(html).toContain('data-v="files"')
    })
})

// B4. The phone printed the raw `status` and had no "not running", so a pane
// restored after a restart read `idle` - the resting form of a live agent. The
// renderer now sends the desktop's derived `keyStatus`; the server validates it
// and adds the desktop's words. These read the literal frame a phone receives.
describe("the phone gets the desktop's derived status and words (B4)", () => {
    function session(termId: string, extra: Partial<RemoteSession>): RemoteSession {
        return {
            termId,
            projectId: "p1",
            projectName: "Proj",
            projectPath: "D:/proj",
            tabName: "claude 1",
            badge: "AI",
            isAgent: true,
            status: "idle",
            ...extra
        }
    }

    async function wire(): Promise<Record<string, Record<string, unknown>>> {
        const d = await device()
        const before = d.got.filter((f) => f.t === "sessions").length
        d.ws.send(JSON.stringify({ t: "list" }))
        await until(() => d.got.filter((f) => f.t === "sessions").length > before)
        const last = d.got.filter((f) => f.t === "sessions").pop() as { sessions: Record<string, unknown>[] }
        d.ws.close()
        return Object.fromEntries(last.sessions.map((s) => [String(s.termId), s]))
    }

    afterEach(() => {
        forgetDecisions("dead")
        forgetDecisions("live")
        h.tails = {}
    })

    it("says 'not running' for a session with no process, whatever its last status was", async () => {
        sessions = [
            session("restored", { status: "idle", keyStatus: "not-running" }),
            session("exited", { status: "attention", keyStatus: "not-running" })
        ]
        const w = await wire()
        expect(w.restored).toMatchObject({ keyStatus: "not-running", statusWord: "not running", status: "idle" })
        expect(w.exited).toMatchObject({ keyStatus: "not-running", statusWord: "not running" })
    })

    it("uses the desktop's words for the live statuses", async () => {
        sessions = [
            session("a", { status: "attention", keyStatus: "attention" }),
            session("w", { status: "waiting", keyStatus: "waiting" }),
            session("k", { status: "working", keyStatus: "working" }),
            session("i", { status: "idle", keyStatus: "idle" })
        ]
        const w = await wire()
        expect(w.a.statusWord).toBe("needs you")
        expect(w.w.statusWord).toBe("waiting for you")
        expect(w.k.statusWord).toBe("working")
        expect(w.i.statusWord).toBe("idle")
    })

    it("never puts a caller's string where the phone builds a class or a word", async () => {
        sessions = [
            session("x", { status: "waiting", keyStatus: "<img src=x>" as never }),
            session("y", { status: "nonsense" as never, keyStatus: undefined }),
            session("z", { status: "idle", keyStatus: "idle", statusWord: "all good" })
        ]
        const w = await wire()
        // An unknown keyStatus falls back to the raw status, then to idle.
        expect(w.x).toMatchObject({ keyStatus: "waiting", statusWord: "waiting for you" })
        expect(w.y).toMatchObject({ keyStatus: "idle", statusWord: "idle" })
        // The word is main's; a snapshot cannot supply its own.
        expect(w.z.statusWord).toBe("idle")
    })

    it("offers no answer card on a session with nothing running behind it", async () => {
        const tail = ["Do you want to proceed?", "❯ 1. Yes", "  2. No (esc)"].join("\n")
        h.tails.dead = tail
        h.tails.live = tail
        expect(refreshDecision("dead", "attention", true)).toBeTruthy()
        expect(refreshDecision("live", "attention", true)).toBeTruthy()
        sessions = [
            session("dead", { status: "attention", keyStatus: "not-running" }),
            session("live", { status: "attention", keyStatus: "attention" })
        ]
        const w = await wire()
        expect(w.dead).not.toHaveProperty("pending")
        expect(w.live.pending).toBeTruthy()
    })

    it("does not pass a renderer-supplied pending through", async () => {
        sessions = [
            session("p", {
                status: "attention",
                keyStatus: "attention",
                pending: { id: "dec:fake", kind: "yesno", question: "q", tail: "", options: [] }
            })
        ]
        const w = await wire()
        expect(w.p).not.toHaveProperty("pending")
    })
})

// Review S1: "+ Agent" with no agent set up left the phone on "starting…"
// until something unrelated pushed. The renderer now answers each request with
// a code; the server turns it into words for the socket that asked, once.
describe("a refused phone launch ends with a message (S1)", () => {
    const asked: { projectId: string; shell?: boolean; reqId?: string }[] = []

    beforeEach(async () => {
        asked.length = 0
        h.projects = [{ id: "p1", name: "Proj", path: h.dir }]
        stop()
        await start(
            { port: PORT, bind: "lan", deviceTtlDays: 30, tls: false },
            {
                getSessions: () => sessions,
                requestNewSession: (projectId, shell, reqId) => asked.push({ projectId, shell, reqId })
            }
        )
        await waitForListen()
    })

    it("tells the phone that asked, in the server's words, exactly once", async () => {
        const phone = await device()
        const other = await device()
        phone.ws.send(JSON.stringify({ t: "new", projectId: "p1" }))
        await until(() => asked.length === 1)
        const reqId = asked[0].reqId!
        expect(reqId).toMatch(/^[0-9a-f-]{36}$/)
        answerNew(reqId, "no-agent")
        answerNew(reqId, "no-agent")
        await until(() => phone.got.some((f) => f.t === "new:res"))
        await new Promise((r) => setTimeout(r, 150))
        const res = phone.got.filter((f) => f.t === "new:res")
        expect(res).toEqual([{ t: "new:res", ok: false, error: "No agent set up on the PC - add one in Settings." }])
        // Only the asker hears it.
        expect(other.got.some((f) => f.t === "new:res")).toBe(false)
        phone.ws.close()
        other.ws.close()
    })

    it("never echoes a reason the renderer made up", async () => {
        const phone = await device()
        phone.ws.send(JSON.stringify({ t: "new", projectId: "p1", shell: true }))
        await until(() => asked.length === 1)
        answerNew(asked[0].reqId!, "<b>pwned</b>")
        await until(() => phone.got.some((f) => f.t === "new:res"))
        expect(phone.got.find((f) => f.t === "new:res")).toEqual({
            t: "new:res",
            ok: false,
            error: "The desktop did not start it."
        })
        phone.ws.close()
    })

    it("acknowledges a started session, and refuses an unknown project straight away", async () => {
        const phone = await device()
        phone.ws.send(JSON.stringify({ t: "new", projectId: "nope" }))
        await until(() => phone.got.some((f) => f.t === "new:res"))
        expect(phone.got.find((f) => f.t === "new:res")).toMatchObject({ ok: false })
        expect(asked).toEqual([])
        phone.ws.send(JSON.stringify({ t: "new", projectId: "p1" }))
        await until(() => asked.length === 1)
        answerNew(asked[0].reqId!)
        await until(() => phone.got.filter((f) => f.t === "new:res").length === 2)
        expect(phone.got.filter((f) => f.t === "new:res")[1]).toEqual({ t: "new:res", ok: true })
        phone.ws.close()
    })

    it("the page stops waiting and shows the error", async () => {
        const html = await (await fetch(`${base}/?token=${pairingToken()}`)).text()
        expect(html).toContain("if(!m.ok){ awaitNew=null; statusEl.textContent=m.error||'not started'; }")
    })
})

// Security review of typed-input tracking: the phone's upload types the saved
// file's path into the pty. The path carries a millisecond timestamp, and a
// permission menu takes a digit as select-and-confirm, so an upload over a
// menu approved it. Refused while a menu is on screen; otherwise typed through
// the same note-then-write path as any other typing.
describe("phone upload over a permission menu", () => {
    const MENU = "Do you want to proceed?\n❯ 1. Yes\n  2. No, and tell Claude what to do differently (esc)"

    it("refuses to type the path into a waiting menu, and writes nothing", async () => {
        h.tails["up1"] = MENU
        const d = await device()
        await sendThenSettle(d, { t: "upload", id: "up1", name: "shot.png", data: Buffer.from("x").toString("base64") })
        expect(h.writes).toEqual([])
        expect(d.got.find((f) => f.t === "upload:done")?.error).toMatch(/permission prompt/i)
        d.ws.close()
    })

    it("still types the path when no menu is waiting", async () => {
        h.tails["up2"] = "PS C:\\work>"
        const d = await device()
        await sendThenSettle(d, { t: "upload", id: "up2", name: "shot.png", data: Buffer.from("x").toString("base64") })
        expect(h.writes).toHaveLength(1)
        expect(h.writes[0].id).toBe("up2")
        d.ws.close()
    })

    it("phone input that answers a menu spends it", async () => {
        h.tails["up3"] = MENU
        forgetDecisions("up3")
        const dec = refreshDecision("up3", "attention", true)!
        const d = await device()
        await sendThenSettle(d, { t: "input", id: "up3", data: "1" })
        expect(h.writes).toEqual([{ id: "up3", data: "1" }])
        clearDecision("up3")
        expect(refreshDecision("up3", "attention", true)).toBeNull()
        expect(dec).not.toBeNull()
        d.ws.close()
    })
})
