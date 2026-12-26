import { execFile, spawn, type ChildProcess } from "child_process"
import { system32Exe } from "./sysExe"
import { existsSync, readFileSync, writeFileSync } from "fs"
import { join } from "path"
import { app } from "electron"

/**
 * "Remote anywhere" (spec 2026-12-10, Route A): expose the local remote server
 * through a private Microsoft Dev Tunnel, so the phone reaches DevDeck from any
 * network with no app on either side.
 *
 * Security shape, and why each piece is here:
 * - The tunnel is PRIVATE: Microsoft refuses every request that isn't signed in
 *   to the tunnel owner's account. We never pass --allow-anonymous, and every
 *   start runs `access reset` so a tunnel someone loosened by hand goes back to
 *   private before it serves anything.
 * - Host and Origin pass through UNCHANGED. By default the tunnel rewrites
 *   Origin to "localhost", which would let any website in the phone's browser
 *   pass the server's cross-site WebSocket check (`originOk`). Unchanged, the
 *   check sees the real tunnel origin and works exactly as it does on a LAN.
 * - The server behind it binds 127.0.0.1 only (chooseBind "tunnel"), so turning
 *   this on can never also expose the local network.
 * - DevDeck's own device token is still required: the tunnel is the first lock,
 *   not the only one.
 *
 * What it does not protect against, stated in Settings: Microsoft terminates
 * TLS at its edge and can read the traffic.
 */

import type { TunnelStatus } from "../shared/tunnel"
export type { TunnelPhase, TunnelStatus } from "../shared/tunnel"

/** Where winget's alias lands. Checked first: an app started before the install
 *  has a PATH without it until it restarts. */
export function devtunnelCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
    const out: string[] = []
    if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "devtunnel.exe"))
    out.push("devtunnel")
    return out
}

/** `devtunnel user show` → the signed-in account, or null when signed out. Pure. */
export function parseUserShow(stdout: string): string | null {
    const m = /Logged in as (.+?)\.?\s*$/m.exec(stdout)
    if (m) return m[1].trim()
    return null
}

/**
 * The tunnel id from `devtunnel create --json`. Searches the parsed JSON for a
 * `tunnelId` key rather than trusting one nesting, and falls back to the text
 * form ("Tunnel ID : abc.asse"). Pure.
 */
export function parseTunnelId(stdout: string): string | null {
    const find = (v: unknown): string | null => {
        if (!v || typeof v !== "object") return null
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            if (k === "tunnelId" && typeof val === "string" && val) return val
            const inner = find(val)
            if (inner) return inner
        }
        return null
    }
    const start = stdout.indexOf("{")
    if (start >= 0) {
        try {
            const id = find(JSON.parse(stdout.slice(start)))
            if (id) return id
        } catch {
            /* fall through to the text form */
        }
    }
    const m = /Tunnel ID\s*:\s*(\S+)/i.exec(stdout)
    return m ? m[1] : null
}

/** A tunnel id we are willing to put on a command line. Pure. */
export function safeTunnelId(id: string): boolean {
    return /^[a-z0-9][a-z0-9.-]{2,80}$/i.test(id)
}

/**
 * The public URL for `port` in `devtunnel host` output, e.g.
 * "Connect via browser: https://abc-7420.asse.devtunnels.ms". Only a
 * devtunnels.ms https URL for exactly this port is accepted. Pure.
 */
export function pickForwardUrl(output: string, port: number): string | null {
    const re = /https:\/\/[a-z0-9.-]+\.devtunnels\.ms\b[^\s,]*/gi
    for (const m of output.match(re) ?? []) {
        try {
            const u = new URL(m)
            if (u.hostname.includes(`-${port}.`)) return `${u.protocol}//${u.host}`
        } catch {
            /* not a URL */
        }
    }
    return null
}

// ---------- state ----------

interface Saved {
    tunnelId?: string
    port?: number
    /** The running `devtunnel host`, so one orphaned by a crash can be stopped next time. */
    hostPid?: number
    usage?: { connections: number; since: number; lastAt: number | null }
}

const STORE = (): string => join(app.getPath("userData"), "tunnel.json")

/**
 * The saved state, `{}` when there is none yet, or `null` when the file is
 * there but could not be read. Only ENOENT is "none": reading a locked file
 * (AV scanner, a concurrent write) as empty and then writing over it erased the
 * tunnel id, and the next start made a second tunnel and left the first one,
 * with whatever access it had, in the account.
 */
function readSaved(): Saved | null {
    try {
        return JSON.parse(readFileSync(STORE(), "utf8")) as Saved
    } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return {}
        console.error("[tunnel] tunnel.json unreadable:", (err as Error)?.message ?? err)
        return null
    }
}

/** Read-modify-write. Writes nothing when the current file can't be read. */
function updateSaved(fn: (s: Saved) => Saved): boolean {
    const cur = readSaved()
    if (cur === null) return false
    try {
        writeFileSync(STORE(), JSON.stringify(fn(cur), null, 2))
        return true
    } catch (err) {
        console.error("[tunnel] could not save tunnel.json:", err)
        return false
    }
}

let exe: string | null = null
let hostProc: ChildProcess | null = null
let gen = 0
let watchdog: ReturnType<typeof setInterval> | null = null

/**
 * Does `access list --json` output allow anonymous access? `true` yes, `false`
 * no, `null` unknown - and unknown is never treated as private.
 *
 * Fails closed: it answers `false` only when it found an access-entry list it
 * recognises (key matched case-insensitively) and every entry in it has a
 * string type, none of them an allowing Anonymous. Anything else - `{}`, an
 * error body, PascalCase or enum-valued fields it can't read - is `null`. A
 * prefix or trailing banner around the JSON is tolerated. Pure.
 */
export function allowsAnonymous(out: string): boolean | null {
    const data = parseEmbeddedJson(out)
    if (data === undefined) return null
    let recognised = false
    let unknown = false
    let found = false
    const field = (o: Record<string, unknown>, name: RegExp): unknown => {
        const k = Object.keys(o).find((key) => name.test(key))
        return k === undefined ? undefined : o[k]
    }
    const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk)
        if (!v || typeof v !== "object") return
        const o = v as Record<string, unknown>
        for (const [key, val] of Object.entries(o)) {
            if (/^accesscontrolentries$/i.test(key) && Array.isArray(val)) {
                recognised = true
                for (const entry of val) {
                    if (!entry || typeof entry !== "object") {
                        unknown = true
                        continue
                    }
                    const type = field(entry as Record<string, unknown>, /^type$/i)
                    if (typeof type !== "string") {
                        unknown = true
                        continue
                    }
                    const deny = field(entry as Record<string, unknown>, /^isdeny$/i)
                    if (/^anonymous$/i.test(type) && deny !== true) found = true
                }
            }
            walk(val)
        }
    }
    walk(data)
    if (found) return true
    return recognised && !unknown ? false : null
}

/** The first JSON value in `out` that parses, tolerating text before or after it. */
function parseEmbeddedJson(out: string): unknown {
    const starts = [...out.matchAll(/[[{]/g)].map((m) => m.index!).slice(0, 20)
    const ends = [...out.matchAll(/[\]}]/g)].map((m) => m.index!).reverse().slice(0, 20)
    for (const st of starts) {
        for (const en of ends) {
            if (en <= st) break
            try {
                return JSON.parse(out.slice(st, en + 1))
            } catch {
                /* try a narrower slice */
            }
        }
    }
    return undefined
}

/** Is `tasklist` output for one PID a devtunnel process? Pure. */
export function isDevtunnelTask(tasklistCsv: string): boolean {
    return /^"devtunnel\.exe"/im.test(tasklistCsv.trim())
}

/**
 * Stop a `devtunnel host` left running by an earlier DevDeck that crashed or
 * was killed. Left alone it keeps forwarding the phone's traffic to this port,
 * and a DevDeck relaunched in Local network mode listens on 0.0.0.0, which
 * includes the loopback address the tunnel connects to. The PID is checked to
 * still be devtunnel.exe first: Windows reuses PIDs.
 */
function killOrphan(): void {
    const saved = readSaved()
    const pid = saved?.hostPid
    if (!pid || !Number.isInteger(pid) || pid === hostProc?.pid) return
    updateSaved((s) => ({ ...s, hostPid: undefined }))
    const tasklist = system32Exe("tasklist")
    const taskkill = system32Exe("taskkill")
    if (!tasklist || !taskkill) return
    execFile(tasklist, ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true }, (err, out) => {
        if (err || !isDevtunnelTask(String(out ?? ""))) return
        // An 'error' with no listener (taskkill blocked by AV) would be an
        // uncaughtException, which main treats as fatal - and this runs at launch.
        spawn(taskkill, ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).on("error", () => {})
    })
}

/** How often a hosted tunnel's privacy is re-checked. */
export const PRIVACY_CHECK_MS = 5 * 60_000

/**
 * Is this port private right now? `true` private, `false` something anonymous
 * is allowed, `null` the check itself failed (unknown, never "fine").
 */
async function portPrivacy(id: string, port: number): Promise<boolean | null> {
    // Both scopes, the same pair the reset covers: a tunnel-wide anonymous
    // entry may not show up in the port's own listing.
    let result: boolean | null = true
    for (const args of [["access", "list", id, "--json"], ["access", "list", id, "-p", String(port), "--json"]]) {
        const list = await run(args)
        const open = list.ok ? allowsAnonymous(list.stdout) : null
        if (open === true) return false
        if (open === null) result = null
    }
    return result
}
let status: TunnelStatus = { phase: "off", usage: { connections: 0, since: Date.now(), lastAt: null } }

function setStatus(patch: Partial<TunnelStatus>): void {
    status = { ...status, ...patch }
}

function run(args: string[], timeout = 30_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
        if (!exe) return resolve({ ok: false, stdout: "", stderr: "devtunnel not found" })
        execFile(exe, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
            resolve({ ok: !err, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
        })
    })
}

/** Find the CLI. Resolves the first candidate that answers `--version`. */
async function locate(): Promise<boolean> {
    for (const c of devtunnelCandidates()) {
        if (c.includes("\\") && !existsSync(c)) continue
        exe = c
        const r = await run(["--version"], 10_000)
        if (r.ok) return true
    }
    exe = null
    return false
}

const firstLine = (s: string): string => s.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? ""

export function getStatus(): TunnelStatus {
    const saved = readSaved()
    return { ...status, usage: saved?.usage ?? status.usage }
}

/** Is the CLI there, and who is signed in? Updates the status; never starts anything. */
export async function refreshAccount(): Promise<TunnelStatus> {
    if (!(await locate())) {
        setStatus({ phase: "missing", error: "The devtunnel tool isn't installed. Install it with: winget install Microsoft.devtunnel" })
        return getStatus()
    }
    const r = await run(["user", "show"])
    const account = parseUserShow(r.stdout)
    setStatus({ account: account ?? undefined })
    if (!account && status.phase !== "up" && status.phase !== "starting") {
        setStatus({ phase: "signed-out", error: undefined })
    }
    return getStatus()
}

/** Sign in, in the browser. GitHub or Microsoft. Resolves when the CLI finishes. */
export async function login(provider: "github" | "microsoft"): Promise<TunnelStatus> {
    if (!(await locate())) return refreshAccount()
    const r = await run(["user", "login", provider === "github" ? "-g" : "-e"], 5 * 60_000)
    if (!r.ok) setStatus({ error: `Sign-in didn't finish: ${firstLine(r.stderr || r.stdout) || "cancelled"}` })
    return refreshAccount()
}

/**
 * Make sure our tunnel exists, is private, and forwards exactly `port` with
 * Host/Origin unchanged. Returns its id.
 *
 * The port is deleted and re-created on EVERY start, never reused: access
 * entries and header rewriting live per port as well as per tunnel, so an
 * existing port could carry an anonymous entry someone added by hand
 * (`access create -p`), or the CLI's default Host/Origin rewrite to localhost
 * (which turns the server's cross-site WebSocket check into a no-op). Deleting
 * the port drops both; "already exists" is never accepted as fine.
 */
async function ensureTunnel(port: number): Promise<string> {
    const saved = readSaved()
    if (saved === null) throw new Error("Couldn't read DevDeck's tunnel.json, so the tunnel wasn't started. Try again in a moment.")
    let id = saved.tunnelId && safeTunnelId(saved.tunnelId) ? saved.tunnelId : ""
    if (id) {
        const shown = await run(["show", id])
        if (!shown.ok) id = "" // expired or deleted: make a new one
    }
    if (!id) {
        const created = await run([
            "create",
            "--host-header", "unchanged",
            "--origin-header", "unchanged",
            "-d", "DevDeck remote",
            "--json"
        ])
        const newId = created.ok ? parseTunnelId(created.stdout) : null
        if (!newId || !safeTunnelId(newId)) {
            throw new Error(`Couldn't create a tunnel: ${firstLine(created.stderr || created.stdout) || "no tunnel id returned"}`)
        }
        id = newId
        if (!updateSaved((s) => ({ ...s, tunnelId: id, port: undefined }))) {
            throw new Error("Couldn't save DevDeck's tunnel.json, so the tunnel wasn't started.")
        }
    }

    // Fresh port, every time (see above). A port number from a hand-edited
    // file is only ever passed to `port delete` after this check.
    const old = Number.isInteger(saved.port) && saved.port !== port ? saved.port : undefined
    if (old) await run(["port", "delete", id, "-p", String(old)])
    await run(["port", "delete", id, "-p", String(port)]) // absent is fine
    const added = await run([
        "port", "create", id,
        "-p", String(port),
        "--protocol", "http",
        "--host-header", "unchanged",
        "--origin-header", "unchanged"
    ])
    if (!added.ok) throw new Error(`Couldn't add port ${port} to the tunnel: ${firstLine(added.stderr || added.stdout)}`)
    updateSaved((s) => ({ ...s, port }))

    // Private, always - tunnel-wide AND for the port - whatever was done to
    // this tunnel outside DevDeck. Refuse to host when it can't be confirmed.
    for (const args of [["access", "reset", id], ["access", "reset", id, "-p", String(port)]]) {
        const reset = await run(args)
        if (!reset.ok) throw new Error(`Couldn't confirm the tunnel is private: ${firstLine(reset.stderr || reset.stdout)}`)
    }
    if ((await portPrivacy(id, port)) !== true) {
        throw new Error("The tunnel still allows anonymous access after a reset, so DevDeck won't host it.")
    }
    return id
}

/** Start hosting. Status moves starting → up (with the URL) or down (with why). */
export async function start(port: number): Promise<TunnelStatus> {
    stop()
    const mine = ++gen
    await refreshAccount()
    if (status.phase === "missing") return getStatus()
    if (!status.account) {
        setStatus({ phase: "signed-out", error: "Sign in to GitHub or Microsoft to start the tunnel." })
        return getStatus()
    }
    setStatus({ phase: "starting", url: undefined, error: undefined })
    let id: string
    try {
        id = await ensureTunnel(port)
    } catch (err) {
        if (mine === gen) setStatus({ phase: "down", error: (err as Error).message })
        return getStatus()
    }
    if (mine !== gen) return getStatus()

    const proc = spawn(exe as string, ["host", id], { windowsHide: true })
    hostProc = proc
    if (proc.pid) updateSaved((s) => ({ ...s, hostPid: proc.pid }))
    let output = ""
    const onChunk = (b: Buffer): void => {
        output = (output + b.toString()).slice(-8000)
        if (mine !== gen) return
        const url = pickForwardUrl(output, port)
        if (url && status.phase !== "up") setStatus({ phase: "up", url, error: undefined })
    }
    proc.stdout?.on("data", onChunk)
    proc.stderr?.on("data", onChunk)
    proc.on("exit", (code) => {
        if (hostProc === proc) hostProc = null
        if (mine !== gen) return
        setStatus({
            phase: "down",
            url: undefined,
            error: `The tunnel stopped (exit ${code ?? "?"}): ${firstLine(output.split(/\r?\n/).reverse().join("\n")) || "no reason given"}`
        })
    })
    proc.on("error", (err) => {
        if (mine !== gen) return
        setStatus({ phase: "down", error: `Couldn't run devtunnel: ${err.message}` })
    })

    // Privacy is checked at start, but anything running under this user's
    // devtunnel login could open the tunnel while it is up. Re-check while
    // hosting: anonymous access found takes it down at once; a check that
    // fails twice running takes it down too, because "unknown" is not "private".
    let failures = 0
    watchdog = setInterval(() => {
        void portPrivacy(id, port).then((ok) => {
            if (mine !== gen) return
            if (ok === true) {
                failures = 0
                return
            }
            if (ok === null && ++failures < 2) return
            const reason =
                ok === false
                    ? "Someone allowed anonymous access to the tunnel while it was up, so DevDeck stopped it."
                    : "DevDeck couldn't confirm the tunnel is still private, so it stopped it."
            stop()
            setStatus({ phase: "down", error: reason })
        })
    }, PRIVACY_CHECK_MS)
    return getStatus()
}

/** Stop hosting. The public URL stops answering as soon as the host process exits. */
export function stop(): void {
    gen++
    if (watchdog) clearInterval(watchdog)
    watchdog = null
    killOrphan()
    const p = hostProc
    hostProc = null
    if (p) updateSaved((s) => ({ ...s, hostPid: undefined }))
    if (p && p.pid) {
        try {
            // The host can leave children; take the whole tree.
            const taskkill = system32Exe("taskkill")
            if (taskkill) spawn(taskkill, ["/pid", String(p.pid), "/T", "/F"], { windowsHide: true }).on("error", () => {})
            else p.kill()
        } catch {
            /* already gone */
        }
    }
    setStatus({ phase: status.phase === "missing" ? "missing" : "off", url: undefined, error: undefined })
}

/** One remote connection arrived over the tunnel. The experiment's measure. */
export function noteConnection(now = Date.now()): void {
    updateSaved((saved) => {
        const usage = saved.usage ?? { connections: 0, since: now, lastAt: null }
        return { ...saved, usage: { ...usage, connections: usage.connections + 1, lastAt: now } }
    })
}

/** For tests. */
export function __resetForTest(): void {
    gen++
    if (watchdog) clearInterval(watchdog)
    watchdog = null
    hostProc = null
    exe = null
    status = { phase: "off", usage: { connections: 0, since: Date.now(), lastAt: null } }
}
