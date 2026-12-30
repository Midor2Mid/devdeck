import { execGit, spawnGit, GIT_NOT_FOUND } from "./gitExec"
import { request as httpsRequest } from "https"
import { stat } from "fs/promises"

export interface GitStatus {
    isRepo: boolean
    branch: string
    /**
     * Uncommitted entries, or **null when the count could not be read**.
     *
     * `null` is the whole point of this type. A failed `git status` - a held
     * `.git/index.lock`, a repo mid-rebase, the 4s timeout - used to resolve
     * `0`, and every surface above renders `0` as the sentence "no uncommitted
     * changes". A number here is a claim about the working tree; when there is
     * no claim to make, say so rather than picking the reassuring number.
     */
    changes: number | null
    /** Tracking branch (e.g. "origin/main"), empty when the branch has no upstream. */
    upstream: string
    /** Commits the local branch is ahead / behind its upstream (0 when unknown). */
    ahead: number
    behind: number
    /**
     * True when the folder is inside a work tree whose branch has no commit
     * yet (a fresh `git init`): `isRepo` stays false, since there is no HEAD
     * to branch or diff from, but "not a git repository" would be untrue.
     */
    unborn?: boolean
    /**
     * True when git itself could not be run (not on PATH). Every other field is
     * then unknown, not "not a repository": nobody could ask the folder. Never
     * set for a folder that is gone - that is `changes: null` without this.
     */
    gitMissing?: boolean
}

export interface PullResult {
    ok: boolean
    /** Git's own summary line on success (e.g. "Already up to date."). */
    summary?: string
    error?: string
}

// `maxBuffer` matches changes.ts. execFile defaults to 1 MB, and
// `-uall` prints every untracked path where `-unormal` printed one line per
// directory - so a project with a large unignored tree could now overflow it,
// land on the failure path, and wear a permanent "couldn't check" chip.
const OPTS = { timeout: 4000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 } as const
/** Pull talks to the network, so it gets a far longer leash than the status polls. */
const NET_OPTS = { timeout: 120000, windowsHide: true } as const

export interface GitIdentity {
    name: string
    email: string
    sshCommand: string
}

function getConfig(cwd: string, key: string): Promise<string> {
    return new Promise((resolve) => {
        execGit(["config", "--local", "--get", key], { cwd, ...OPTS }, (err, out) => {
            resolve(err ? "" : out.trim())
        })
    })
}

function setConfig(cwd: string, key: string, value: string): Promise<void> {
    return new Promise((resolve) => {
        const args = value
            ? ["config", "--local", key, value]
            : ["config", "--local", "--unset", key]
        execGit(args, { cwd, ...OPTS }, () => resolve())
    })
}

export async function getIdentity(cwd: string): Promise<GitIdentity> {
    const [name, email, sshCommand] = await Promise.all([
        getConfig(cwd, "user.name"),
        getConfig(cwd, "user.email"),
        getConfig(cwd, "core.sshCommand")
    ])
    return { name, email, sshCommand }
}

export async function setIdentity(cwd: string, id: GitIdentity): Promise<GitIdentity> {
    await setConfig(cwd, "user.name", id.name)
    await setConfig(cwd, "user.email", id.email)
    await setConfig(cwd, "core.sshCommand", id.sshCommand)
    return getIdentity(cwd)
}

/**
 * Hand a username/PAT to Git's credential store for a host, so all HTTPS git
 * operations (terminal pushes, the in-app PR push) authenticate without the
 * token ever touching git config or a remote URL. The password is fed on stdin
 * (never argv, so it can't leak via a process listing). Relies on a configured
 * credential.helper (Git Credential Manager is the default on Git for Windows);
 * with no helper this is a harmless no-op.
 */
export function cacheCredential(
    host: string,
    username: string,
    password: string
): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
        if (!password) {
            resolve({ ok: false, error: "No token stored for this account." })
            return
        }
        const h = (host || "github.com").trim()
        const user = (username || "x-access-token").trim()
        let child: ReturnType<typeof spawnGit>
        try {
            child = spawnGit(["credential", "approve"], { windowsHide: true })
        } catch (e) {
            // Git not on PATH: refuse with the reason, never spawn a bare name.
            resolve({ ok: false, error: (e as Error).message })
            return
        }
        let err = ""
        child.stderr.on("data", (d) => (err += d))
        child.on("error", (e) => resolve({ ok: false, error: e.message }))
        child.on("close", (code) =>
            resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim() || `git exited ${code}` })
        )
        child.stdin.write(`protocol=https\nhost=${h}\nusername=${user}\npassword=${password}\n\n`)
        child.stdin.end()
    })
}

/** Check a GitHub PAT by calling /user; returns the login on success. */
export function verifyGitHubToken(
    pat: string
): Promise<{ ok: boolean; login?: string; error?: string }> {
    return new Promise((resolve) => {
        if (!pat) {
            resolve({ ok: false, error: "No token stored." })
            return
        }
        const req = httpsRequest(
            {
                hostname: "api.github.com",
                path: "/user",
                method: "GET",
                timeout: 8000,
                headers: {
                    "User-Agent": "DevDeck",
                    Authorization: `Bearer ${pat}`,
                    Accept: "application/vnd.github+json"
                }
            },
            (res) => {
                let body = ""
                res.on("data", (d) => (body += d))
                res.on("end", () => {
                    if (res.statusCode === 200) {
                        try {
                            resolve({ ok: true, login: (JSON.parse(body) as { login?: string }).login })
                        } catch {
                            resolve({ ok: true })
                        }
                    } else {
                        resolve({ ok: false, error: `HTTP ${res.statusCode}` })
                    }
                })
            }
        )
        req.on("error", (e) => resolve({ ok: false, error: e.message }))
        req.on("timeout", () => {
            req.destroy()
            resolve({ ok: false, error: "timeout" })
        })
        req.end()
    })
}

/**
 * Parse the `## ` header line of `git status --porcelain -b`, which carries the
 * tracking branch and divergence:
 *   `## main...origin/main [ahead 1, behind 2]`
 * A branch with no upstream has no `...` part, and a detached HEAD reads
 * `## HEAD (no branch)` - both yield an empty upstream and zero counts. Pure.
 */
export function parseBranchLine(line: string): { upstream: string; ahead: number; behind: number } {
    const none = { upstream: "", ahead: 0, behind: 0 }
    if (!line.startsWith("## ")) return none
    const head = line.slice(3)
    const sep = head.indexOf("...")
    if (sep < 0) return none
    const rest = head.slice(sep + 3)
    // Upstream name runs to the divergence bracket (or end of line).
    const upstream = (rest.split(" [")[0] ?? "").trim()
    if (!upstream) return none
    const ahead = Number(rest.match(/ahead (\d+)/)?.[1] ?? 0)
    const behind = Number(rest.match(/behind (\d+)/)?.[1] ?? 0)
    return { upstream, ahead, behind }
}

/**
 * Did this cwd resolve as a directory?
 *
 * `false` means we could not confirm that it did - either the OS said nothing
 * is there, or the stat itself failed. The three-state grammar (ok / missing /
 * unchecked) lives in `main/projects.ts` and is what the UI renders; here the
 * two non-ok answers deliberately collapse, because they produce the same fact
 * about the COUNT: it is unknown either way, and unknown is not zero.
 *
 * Async, like the probe and for the same reason: a synchronous stat against a
 * disconnected share would block main for as long as the OS takes to answer,
 * and this runs on a 12s poll.
 */
async function cwdResolves(cwd: string): Promise<boolean> {
    try {
        return (await stat(cwd)).isDirectory()
    } catch {
        return false
    }
}

const MISSING_GIT: GitStatus = { isRepo: false, branch: "", changes: null, upstream: "", ahead: 0, behind: 0, gitMissing: true }

/** Branch + uncommitted-change count for a directory (empty if not a git repo). */
export function gitStatus(cwd: string): Promise<GitStatus> {
    return new Promise((resolve) => {
        execGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd, ...OPTS }, (err, stdout) => {
            if (err) {
                // No git at all is a third failure, and the one that must not be
                // reported as a fact about the folder: with git absent every
                // folder read as "not a git repository" with 0 changes.
                //
                // Decided from gitBin() finding nothing (execGit's own
                // GIT_NOT_FOUND), never from a bare ENOENT: execFile raises
                // ENOENT for a cwd that does not exist too, and one moved
                // folder then said "git not found" for the whole machine.
                if (err.message === GIT_NOT_FOUND) return resolve({ ...MISSING_GIT })
                // Two very different failures land here and `execFile` cannot
                // tell them apart: a folder that simply is not a git repo (the
                // common case) and a cwd that does not exist at all. This
                // answered `changes: 0` for both - and zero is a claim about a
                // working tree, which there is none of when the folder is gone.
                // The type's own doc comment already insists unknown is not
                // zero; this was the one path still deciding otherwise.
                void cwdResolves(cwd).then((ok) => {
                    const answer = { isRepo: false, branch: "", changes: ok ? 0 : null, upstream: "", ahead: 0, behind: 0 }
                    if (!ok) return resolve(answer)
                    // The folder is there and the spawn still failed ENOENT: the
                    // binary gitBin() found has gone since (uninstalled mid-run).
                    if ((err as NodeJS.ErrnoException).code === "ENOENT") return resolve({ ...MISSING_GIT })
                    // HEAD also fails to resolve in a repo with no commit yet.
                    execGit(["rev-parse", "--is-inside-work-tree"], { cwd, ...OPTS }, (e3, out3) =>
                        resolve(!e3 && out3.trim() === "true" ? { ...answer, unborn: true } : answer)
                    )
                })
                return
            }
            const branch = stdout.trim()
            // `-b` adds the tracking header for free - same process, no extra poll
            // cost, and it's what tells the deck whether a pull has anything to do.
            // `-uall` because git's default `-unormal` collapses a wholly untracked
            // directory into ONE entry: an agent that scaffolded forty new files
            // contributed `1` to the number the whole review queue is sorted by.
            execGit(["status", "--porcelain", "-b", "-uall"], { cwd, ...OPTS }, (e2, out2) => {
                if (e2) {
                    // The count is unknown, and unknown is not zero. This path had
                    // no discriminator at all: a held index.lock and a clean tree
                    // resolved to the same value.
                    resolve({ isRepo: true, branch, changes: null, upstream: "", ahead: 0, behind: 0 })
                    return
                }
                const lines = out2.split("\n")
                const changes = lines.filter((l) => l.trim() && !l.startsWith("## ")).length
                const track = parseBranchLine(lines.find((l) => l.startsWith("## ")) ?? "")
                resolve({ isRepo: true, branch, changes, ...track })
            })
        })
    })
}

/**
 * Fast-forward the current branch from its upstream. `--ff-only` is deliberate:
 * a one-click button must never invent a merge commit or drop the working tree
 * into a conflicted state - if the branch has diverged, it fails and says so,
 * and the resolution stays a conscious decision in the terminal.
 */
export function pullLatest(cwd: string): Promise<PullResult> {
    return new Promise((resolve) => {
        execGit(["pull", "--ff-only"], { cwd, ...NET_OPTS }, (err, stdout, stderr) => {
            const out = (stdout ?? "").trim()
            const errOut = (stderr ?? "").trim()
            if (!err) {
                resolve({ ok: true, summary: out.split("\n")[0] || "Pulled." })
                return
            }
            resolve({ ok: false, error: errOut.split("\n")[0] || out.split("\n")[0] || "git pull failed" })
        })
    })
}
