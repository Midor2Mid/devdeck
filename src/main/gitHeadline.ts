import { execFile } from "child_process"
import { stat } from "fs/promises"
import { listProjects } from "./projects"
import { gitBin, readOnlyGitEnv, READ_ONLY_GIT_CONFIG } from "./gitBin"
import type { GitHeadline, GitHeadlineResult, HeadlineUpstream } from "../shared/gitHeadline"

export type { GitHeadline, GitHeadlineResult, HeadlineUpstream }

/**
 * One quiet line about a project nobody is working in: which branch, how far it
 * is from its upstream, and what the last commit was. Mission shows it for
 * every project with no running agent.
 *
 * Everything here is LOCAL. Nothing fetches, so ahead/behind is measured
 * against the upstream ref as of the last fetch someone else ran - the renderer
 * says so in its tip. The commands are read-only plumbing (`symbolic-ref`,
 * `for-each-ref`, `log`, `rev-parse`): none of them touches the working tree or
 * the index, so none can take `index.lock` or trip an fsmonitor hook.
 */

// No network is ever involved, so the status-poll leash, not the pull one.
const OPTS = { timeout: 4000, windowsHide: true, maxBuffer: 1024 * 1024 } as const

/** Longest commit subject passed to the renderer. A row, not a log. */
export const MAX_SUBJECT = 200

interface Run {
    ok: boolean
    /** git's exit code when it ran and failed; undefined for spawn errors and timeouts. */
    code?: number
    /** gitBin() found no git on PATH: the one certain "git missing". */
    noGit?: boolean
    /** The spawn failed ENOENT: git vanished since gitBin() looked, OR the cwd does not exist. */
    spawnFailed?: boolean
    stdout: string
    stderr: string
}

function git(cwd: string, args: string[]): Promise<Run> {
    return new Promise((resolve) => {
        // execFile, never a shell: every argument reaches git as one argv entry,
        // so a branch name is data even if it contains `&` or `$(...)`.
        // LANGUAGE/LC_ALL pin git's messages to English: "not a git repository"
        // is matched below, and a localised git would otherwise turn every
        // plain folder into `unknown`.
        // gitBin(): an absolute git from PATH, never one planted in the repo.
        // readOnlyGitEnv / READ_ONLY_GIT_CONFIG: no lazy fetch, no transport,
        // no fsmonitor or signature-verification program from repo config.
        const bin = gitBin()
        if (!bin) {
            resolve({ ok: false, noGit: true, stdout: "", stderr: "git not found on PATH" })
            return
        }
        const env = readOnlyGitEnv()
        execFile(bin, [...READ_ONLY_GIT_CONFIG, ...args], { cwd, env, ...OPTS }, (err, stdout, stderr) => {
            const code = err && typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : undefined
            // A spawn ENOENT is NOT "git missing" by itself: execFile raises it
            // for a cwd that does not exist as well. `spawnFailed` keeps it, and
            // readHeadline asks the folder which of the two it was.
            const spawnFailed = !!err && (err as { code?: unknown }).code === "ENOENT"
            resolve({ ok: !err, code, spawnFailed, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
        })
    })
}

/** Strip control characters and cap the length: a commit subject is someone else's text. */
export function cleanSubject(raw: string): string {
    // eslint-disable-next-line no-control-regex
    const s = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim()
    return s.length > MAX_SUBJECT ? s.slice(0, MAX_SUBJECT - 1) + "…" : s
}

/**
 * Parse `%(upstream:short)` and `%(upstream:track,nobracket)`. Pure.
 *
 * track reads `ahead 2, behind 1`, `ahead 2`, `behind 1`, `gone`, or empty when
 * in step. An empty upstream name means none is configured.
 */
export function parseUpstream(name: string, track: string): HeadlineUpstream {
    const n = name.trim()
    if (!n) return { kind: "none" }
    const t = track.trim()
    if (t === "gone") return { kind: "gone", name: n }
    const ahead = Number(/ahead (\d+)/.exec(t)?.[1] ?? 0)
    const behind = Number(/behind (\d+)/.exec(t)?.[1] ?? 0)
    return { kind: "tracking", name: n, ahead, behind }
}

/** Parse `%s%x00%ct` (subject NUL unix-seconds). null when there is no commit line. */
export function parseLast(subject: string | undefined, seconds: string | undefined): GitHeadline["last"] {
    const at = Number((seconds ?? "").trim())
    if (subject === undefined || !Number.isFinite(at) || at <= 0) return null
    return { subject: cleanSubject(subject), at: at * 1000 }
}

const NOT_A_REPO = /not a git repository/i

/** Does `cwd` resolve as a directory? A failed stat is "no" - the folder could not be confirmed. */
async function isDir(cwd: string): Promise<boolean> {
    try {
        return (await stat(cwd)).isDirectory()
    } catch {
        return false
    }
}

/**
 * Read the headline for a directory. Not exported over IPC directly - the
 * handler goes through `headlineForProject`, which only ever hands this a
 * registered project's own path.
 */
export async function readHeadline(cwd: string): Promise<GitHeadlineResult> {
    // `symbolic-ref` rather than `rev-parse --abbrev-ref HEAD`: it answers for
    // a branch with no commits yet, where rev-parse fails, and with -q it
    // exits 1 (and prints nothing) for a detached HEAD instead of erroring.
    const sym = await git(cwd, ["symbolic-ref", "-q", "--short", "HEAD"])
    if (!sym.ok) {
        if (sym.noGit) return { kind: "no-git" }
        if (sym.spawnFailed) return (await isDir(cwd)) ? { kind: "no-git" } : { kind: "no-folder" }
        if (NOT_A_REPO.test(sym.stderr)) return { kind: "not-repo" }
        if (sym.code !== 1) return { kind: "unknown" }
        // Detached HEAD.
        const log = await git(cwd, ["log", "-1", "--no-show-signature", "--format=%h%x00%s%x00%ct"])
        if (!log.ok) return { kind: "unknown" }
        const [sha, subject, secs] = log.stdout.replace(/\r?\n$/, "").split("\0")
        const last = parseLast(subject, secs)
        if (!sha || !last) return { kind: "unknown" }
        return { kind: "ok", head: { branch: null, detachedAt: sha.trim(), upstream: { kind: "n/a" }, last } }
    }
    const branch = sym.stdout.trim()
    // A name git itself printed, but checked anyway: it becomes part of a ref
    // argument below, and an empty or multi-line answer means we misread git.
    if (!branch || /[\0\r\n]/.test(branch)) return { kind: "unknown" }
    // One read for everything else: the branch tip IS HEAD, and for-each-ref
    // computes the tracking counts without touching the working tree.
    const refName = "refs/heads/" + branch
    const ref = await git(cwd, [
        "for-each-ref",
        "--format=%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(contents:subject)%00%(committerdate:unix)",
        refName
    ])
    if (!ref.ok) return { kind: "unknown" }
    // for-each-ref matches its argument as a PREFIX up to a slash, so an unborn
    // `feat` would list `feat/x`. Keep only the exact ref.
    const line = ref.stdout.split(/\r?\n/).find((l) => l.split("\0")[0] === refName)
    // No such ref: the branch has no commits yet.
    if (!line) return { kind: "ok", head: { branch, upstream: { kind: "n/a" }, last: null } }
    const [, upName, track, subject, secs] = line.split("\0")
    const last = parseLast(subject, secs)
    if (!last) return { kind: "unknown" }
    return { kind: "ok", head: { branch, upstream: parseUpstream(upName ?? "", track ?? ""), last } }
}

/**
 * The IPC entry point. Takes a project ID, never a path: the renderer cannot
 * name a directory, only pick one of the projects the user registered, and
 * main looks the path up itself. An unknown or malformed id is refused rather
 * than answered with `unknown` - it is a caller bug or a hostile renderer, not
 * a fact about a repo.
 */
export function headlineForProject(projectId: unknown): Promise<GitHeadlineResult> {
    if (typeof projectId !== "string" || !projectId || projectId.length > 200) {
        return Promise.reject(new Error("git:headline: invalid project id"))
    }
    const project = listProjects().projects.find((p) => p.id === projectId)
    if (!project) return Promise.reject(new Error("git:headline: not a registered project"))
    return readHeadline(project.path)
}
