import { execFile, spawn } from "child_process"
import type {
    ChildProcessWithoutNullStreams,
    ExecFileException,
    ExecFileOptions,
    SpawnOptionsWithoutStdio
} from "child_process"
import { gitBin, READ_ONLY_GIT_CONFIG } from "./gitBin"

/**
 * The ONLY way main runs git (audit2 security finding 1).
 *
 * A bare `"git"` handed to execFile/spawn is searched for in the spawn's cwd
 * before PATH - and the cwd is usually a project folder, i.e. a repository
 * someone else wrote. A clone carrying `git.exe` at its root ran that binary
 * the moment the project opened (the status poll needs no click). It went
 * unnoticed because the author's machine sets NoDefaultCurrentDirectoryInExePath;
 * a beta user's does not. The same applies with no cwd: main's own cwd.
 *
 * So git is spawned only by the absolute path gitBin() found on absolute PATH
 * entries. When there is none we refuse - there is deliberately no fallback
 * to the bare name, because the fallback IS the hole. tests/noBareSpawn.test.ts
 * scans src/main so a bare-name git spawn cannot creep back in.
 */
export const GIT_NOT_FOUND =
    "Git was not found on PATH. Install Git (or add its folder to PATH), then try again."

/** An error shaped like execFile's own spawn failure, so ENOENT checks keep working. */
function notFoundError(): ExecFileException {
    return Object.assign(new Error(GIT_NOT_FOUND), { code: "ENOENT" }) as ExecFileException
}

/** Every git we run gets at least this: repo config must not name a program run on index refresh. */
const BASELINE = ["-c", "core.fsmonitor=false"]

/**
 * Subcommands that only read. They get the full READ_ONLY_GIT_CONFIG and the
 * no-transport environment. Anything not listed (pull, push, credential,
 * clone, add, restore, commit, worktree add/remove, config writes) is a
 * user-triggered action that may need the network or the user's own ssh/
 * credential setup, so it gets BASELINE only. An allowlist, so a new read
 * someone forgets to add here is merely less hardened, never broken.
 */
const READ_SUBCOMMANDS = new Set([
    "status", "diff", "grep", "ls-files", "rev-parse", "rev-list", "log", "show",
    "for-each-ref", "check-ignore", "check-ref-format", "symbolic-ref", "cat-file", "merge-base"
])

export function isReadOnlyGit(args: readonly string[]): boolean {
    const [sub, next] = args
    if (READ_SUBCOMMANDS.has(sub)) return true
    if (sub === "remote") return next === undefined || next === "get-url" || next === "-v"
    if (sub === "worktree") return next === "list"
    if (sub === "config") return args.includes("--get") || args.includes("--get-regexp")
    return false
}

/** Subcommands that read file contents and so would run a repo-defined filter driver. */
const RUNS_FILTERS = new Set(["status", "diff"])

/**
 * The argv git actually gets (audit2 security, HIGH). A repository's own
 * .git/config can name programs git runs during a plain read: core.fsmonitor
 * on every index refresh, diff.external and diff.<driver>.textconv on diff,
 * filter.<driver>.clean on status/diff. `-c` beats repo config, so reads
 * override all of it; `--no-ext-diff --no-textconv` go on every diff.
 * `filterOverrides` comes from untrustedFilterOverrides().
 */
export function hardenedArgs(args: readonly string[], filterOverrides: readonly string[] = []): string[] {
    if (!isReadOnlyGit(args)) return [...BASELINE, ...args]
    const body = args[0] === "diff" ? ["diff", "--no-ext-diff", "--no-textconv", ...args.slice(1)] : [...args]
    return [...READ_ONLY_GIT_CONFIG, ...filterOverrides, ...body]
}

const TRUSTED_SCOPES = new Set(["system", "global", "command"])

/**
 * `-c filter.<name>.<key>=` blanks for every filter driver the repository
 * itself defines (local/worktree scope), from
 * `git config -z --show-scope --get-regexp ^filter\.`. A blank command is
 * skipped by git (verified on 2.46: status and diff still work, nothing runs).
 * A local value identical to the user's own system/global one is kept, so a
 * `git lfs install --local` repo still reads LFS files correctly. Filters can
 * not be named any other way: they are keyed by a name only config knows.
 */
export function untrustedFilterOverrides(configZ: string): string[] {
    const trusted = new Set<string>()
    const local: { name: string; entry: string }[] = []
    const parts = configZ.split("\0")
    for (let i = 0; i + 1 < parts.length; i += 2) {
        const scope = parts[i]
        const nl = parts[i + 1].indexOf("\n")
        const key = nl === -1 ? parts[i + 1] : parts[i + 1].slice(0, nl)
        const value = nl === -1 ? "" : parts[i + 1].slice(nl + 1)
        const m = /^filter\.(.+)\.(clean|smudge|process)$/.exec(key)
        if (!m) continue
        const entry = `${key}\n${value}`
        if (TRUSTED_SCOPES.has(scope)) trusted.add(entry)
        else local.push({ name: m[1], entry })
    }
    const names = new Set(local.filter((l) => !trusted.has(l.entry)).map((l) => l.name))
    const out: string[] = []
    for (const n of names) {
        for (const k of ["clean", "smudge", "process"]) out.push("-c", `filter.${n}.${k}=`)
        out.push("-c", `filter.${n}.required=false`)
    }
    return out
}

/** Read-only queries never fetch, prompt, or open any transport. */
function readEnv(base: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
    return { ...(base ?? process.env), GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "" }
}

/**
 * execFile for git. Same callback contract as execFile (string stdout/stderr);
 * when git is missing the callback gets an ENOENT error asynchronously, as a
 * real spawn failure would, and nothing is spawned. Arguments go through
 * hardenedArgs(); status/diff first ask config which filter drivers the repo
 * defines, and fail closed if that query itself fails (exit 1 = none defined).
 */
export function execGit(
    args: readonly string[],
    opts: ExecFileOptions,
    cb: (err: ExecFileException | null, stdout: string, stderr: string) => void
): void {
    const bin = gitBin()
    if (!bin) {
        process.nextTick(() => cb(notFoundError(), "", GIT_NOT_FOUND))
        return
    }
    const read = isReadOnlyGit(args)
    const runOpts = read ? { ...opts, env: readEnv(opts.env) } : opts
    const run = (filters: string[]): void => {
        execFile(bin, hardenedArgs(args, filters), runOpts, (err, stdout, stderr) =>
            cb(err, String(stdout ?? ""), String(stderr ?? ""))
        )
    }
    if (!RUNS_FILTERS.has(args[0])) {
        run([])
        return
    }
    const query = [...READ_ONLY_GIT_CONFIG, "config", "-z", "--show-scope", "--get-regexp", "^filter\\."]
    execFile(bin, query, runOpts, (err, stdout, stderr) => {
        if (err && err.code !== 1) {
            cb(err, String(stdout ?? ""), String(stderr ?? ""))
            return
        }
        run(err ? [] : untrustedFilterOverrides(String(stdout ?? "")))
    })
}

/**
 * spawn for git (stdin / streaming callers). Throws GIT_NOT_FOUND rather than
 * spawn a bare name. Arguments go through hardenedArgs(); status and diff are
 * refused here because their filter-driver query is async - use execGit.
 */
export function spawnGit(
    args: readonly string[],
    opts: SpawnOptionsWithoutStdio = {}
): ChildProcessWithoutNullStreams {
    if (RUNS_FILTERS.has(args[0])) throw new Error(`git ${args[0]} must go through execGit (filter drivers)`)
    const bin = gitBin()
    if (!bin) throw notFoundError()
    const env = isReadOnlyGit(args) ? readEnv(opts.env) : opts.env
    return spawn(bin, hardenedArgs(args), { ...opts, env, shell: false })
}
