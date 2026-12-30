import { execFile } from "child_process"
import { findOnPath } from "./gitBin"
import { system32Exe } from "./sysExe"
import type { DockerContainer, ListenPort, SystemInfo } from "../preload/index"

/** Parse `docker ps --format "{{.Names}}\t{{.Status}}\t{{.Ports}}"`. */
export function parseDockerPs(stdout: string): DockerContainer[] {
    const out: DockerContainer[] = []
    for (const raw of stdout.split("\n")) {
        const line = raw.trim()
        if (!line) continue
        const [name, status = "", ports = ""] = line.split("\t")
        if (name) out.push({ name, status, ports })
    }
    return out
}

/** Parse `netstat -ano -p TCP`: LISTENING ports (port + pid), deduped by port. */
export function parseNetstat(stdout: string): ListenPort[] {
    const seen = new Set<number>()
    const out: ListenPort[] = []
    for (const raw of stdout.split("\n")) {
        const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(raw)
        if (!m) continue
        const port = Number(m[1])
        if (seen.has(port)) continue
        seen.add(port)
        out.push({ port, pid: Number(m[2]) })
    }
    return out
}

/**
 * Parse `tasklist /FO CSV /NH` into pid -> image name. Only well-formed rows
 * count; anything else is skipped rather than guessed at.
 */
export function parseTasklist(stdout: string): Map<number, string> {
    const out = new Map<number, string>()
    for (const raw of stdout.split("\n")) {
        const m = /^"([^"]+)","(\d+)"/.exec(raw.trim())
        if (m) out.set(Number(m[2]), m[1])
    }
    return out
}

/** One tasklist run: its stdout, or `null` when it could not run, failed or timed out. */
export type TasklistRunner = (args: string[]) => Promise<string | null>

const runTasklist: TasklistRunner = (args) =>
    new Promise((resolve) => {
        const tasklist = system32Exe("tasklist")
        if (!tasklist) {
            resolve(null)
            return
        }
        execFile(tasklist, args, { timeout: 4000, windowsHide: true, maxBuffer: 4_000_000 }, (err, stdout) =>
            resolve(err ? null : stdout || "")
        )
    })

/**
 * Past this many pids one unfiltered tasklist is cheaper than a call per pid:
 * unfiltered costs 1.2-1.7 s on ~375 processes (it opens every process for its
 * memory column), a `PID eq n` call ~300 ms, ten of them in parallel ~0.6-0.8 s.
 */
export const PER_PID_MAX = 12

/**
 * pid -> process name for `pids` only, or `null` when tasklist could not run
 * or a pid is not a positive integer. Without `pids`, every process.
 *
 * tasklist ANDs repeated `/FI` filters, so there is no one-call "any of these
 * pids"; each pid gets its own filtered call, in parallel. Any one of them
 * failing makes the whole answer `null` - the callers already read `null` as
 * "could not find out" (agentAlive fails closed on it, shellBusy open), and a
 * partial map would turn "could not ask" into "not running". A row is kept
 * only for a pid that was asked about, so a filter tasklist ignored cannot
 * name some other process.
 */
export async function processNames(
    pids?: readonly number[],
    run: TasklistRunner = runTasklist
): Promise<Map<number, string> | null> {
    if (!pids) {
        const out = await run(["/FO", "CSV", "/NH"])
        return out === null ? null : parseTasklist(out)
    }
    // The pid goes into an argument; only a plain integer may get there.
    if (!pids.every((p) => Number.isSafeInteger(p) && p > 0 && p <= 0xffffffff)) return null
    const wanted = [...new Set(pids)]
    if (wanted.length === 0) return new Map()
    const outputs =
        wanted.length > PER_PID_MAX
            ? [await run(["/FO", "CSV", "/NH"])]
            : await Promise.all(wanted.map((p) => run(["/FO", "CSV", "/NH", "/FI", `PID eq ${p}`])))
    if (outputs.some((o) => o === null)) return null
    const names = new Map<number, string>()
    for (const out of outputs) {
        for (const [pid, name] of parseTasklist(out as string)) {
            if (wanted.includes(pid)) names.set(pid, name)
        }
    }
    return names
}

function dockerInfo(): Promise<{ dockerAvailable: boolean; docker: DockerContainer[] }> {
    return new Promise((resolve) => {
        // docker lives wherever its installer put it, so PATH - but only the
        // absolute entries, never main's cwd (findOnPath).
        const docker = findOnPath("docker")
        if (!docker) {
            resolve({ dockerAvailable: false, docker: [] })
            return
        }
        execFile(
            docker,
            ["ps", "--format", "{{.Names}}\t{{.Status}}\t{{.Ports}}"],
            { timeout: 4000, windowsHide: true },
            (err, stdout) => {
                if (err && (err as NodeJS.ErrnoException).code === "ENOENT") {
                    resolve({ dockerAvailable: false, docker: [] })
                    return
                }
                resolve({ dockerAvailable: true, docker: parseDockerPs(stdout || "") })
            }
        )
    })
}

function portsInfo(): Promise<ListenPort[]> {
    return new Promise((resolve) => {
        const netstat = system32Exe("netstat")
        if (!netstat) {
            resolve([])
            return
        }
        execFile(
            netstat,
            ["-ano", "-p", "TCP"],
            { timeout: 4000, windowsHide: true, maxBuffer: 4_000_000 },
            (_err, stdout) => {
                // Non-system (user/dev) ports only, capped for a calm strip.
                resolve(parseNetstat(stdout || "").filter((p) => p.port >= 1024).slice(0, 24))
            }
        )
    })
}

/** Ambient system state for the Mission Control strip: Docker + listening ports. */
export async function info(): Promise<SystemInfo> {
    const [docker, ports] = await Promise.all([dockerInfo(), portsInfo()])
    // Name only the pids behind the chips (at most 24), not every process.
    const names = ports.length > 0 ? await processNames(ports.map((p) => p.pid).filter((pid) => pid > 0)) : null
    // A port chip's tip said only "pid 8020", which nobody can act on. The name
    // is attached only when tasklist answered for that pid - never guessed.
    return { ...docker, ports: ports.map((p) => (names?.has(p.pid) ? { ...p, name: names.get(p.pid) } : p)) }
}
