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
 * status/diff also get `--ignore-submodules=dirty`: without it git recurses
 * into each submodule's working tree, where that submodule's own config and
 * filters apply and none of our blanking reaches (verified on 2.46).
 * `--submodule=short` (and `-c diff.submodule=short`) stop the same recursion
 * through `diff.submodule=diff`, where the submodule's diff.external ran.
 * Filter drivers are blanked through the environment - see filterScan().
 */
export function hardenedArgs(args: readonly string[]): string[] {
    if (!isReadOnlyGit(args)) return [...BASELINE, ...args]
    const [sub, ...rest] = args
    const extra =
        sub === "diff"
            ? ["--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "--submodule=short"]
            : sub === "status"
              ? ["--ignore-submodules=dirty"]
              : []
    return [...READ_ONLY_GIT_CONFIG, sub, ...extra, ...rest]
}

const TRUSTED_SCOPES = new Set(["system", "global", "command"])
const UNTRUSTED_SCOPES = new Set(["local", "worktree"])
const FILTER_CMDS = new Set(["clean", "smudge", "process"])
const PREFIX = "filter."

/** Why a status/diff was refused rather than run with a filter we could not blank. */
export const FILTER_REFUSED =
    "This repository's git config defines a filter driver DevDeck cannot safely switch off, so it was not read automatically. Run git there yourself if you trust it."

export type FilterScan = { ok: true; keys: string[] } | { ok: false }

/**
 * The config keys (`filter.<name>.<cmd>`, plus `.required`) to blank for every filter driver
 * the repository itself defines (local/worktree scope), from the raw bytes of
 * `git config -z --show-scope --get-regexp ^filter\.`.
 *
 * Parsed by position, not by regex: a `.+` pattern missed names containing a
 * newline and mangled non-UTF-8 ones, and a miss there means the filter runs.
 * So anything from an untrusted scope that cannot be represented EXACTLY -
 * invalid UTF-8, an unknown scope, a key with no `<name>.<cmd>` shape, a
 * ragged record list - returns { ok: false } and the caller refuses the read.
 *
 * A local entry byte-identical to one from the user's own system/global
 * config is kept, so a `git lfs install --local` repo still reads LFS files.
 */
export function filterScan(configZ: Buffer): FilterScan {
    const tokens: Buffer[] = []
    let from = 0
    for (let i = 0; i < configZ.length; i++) {
        if (configZ[i] === 0) {
            tokens.push(configZ.subarray(from, i))
            from = i + 1
        }
    }
    // -z terminates every field, so a well-formed answer has no trailing bytes
    // and an even number of fields (scope, key\nvalue).
    if (from !== configZ.length || tokens.length % 2 !== 0) return { ok: false }
    const trusted = new Set<string>()
    const untrusted: { key: string; exact: string }[] = []
    for (let i = 0; i < tokens.length; i += 2) {
        const scope = tokens[i].toString("latin1")
        const rec = tokens[i + 1]
        const exact = rec.toString("latin1") // byte-exact, for the identity check
        if (TRUSTED_SCOPES.has(scope)) {
            trusted.add(exact)
            continue
        }
        if (!UNTRUSTED_SCOPES.has(scope)) return { ok: false }
        const text = rec.toString("utf8")
        if (!Buffer.from(text, "utf8").equals(rec)) return { ok: false }
        const nl = text.indexOf("\n")
        const key = nl === -1 ? text : text.slice(0, nl)
        if (!key.startsWith(PREFIX)) return { ok: false }
        const dot = key.lastIndexOf(".")
        if (dot <= PREFIX.length) return { ok: false }
        if (!FILTER_CMDS.has(key.slice(dot + 1))) continue // required, etc.
        untrusted.push({ key, exact })
    }
    const names = new Set<string>()
    for (const u of untrusted) if (!trusted.has(u.exact)) names.add(u.key.slice(PREFIX.length, u.key.lastIndexOf(".")))
    const keys: string[] = []
    for (const n of names) {
        for (const c of FILTER_CMDS) keys.push(`${PREFIX}${n}.${c}`)
        // A blank command with required=true is an error, not a skip.
        keys.push(`${PREFIX}${n}.required`)
    }
    return { ok: true, keys }
}

/**
 * `keys` blanked through GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n,
 * appended after any the caller already set. Not `-c`: `-c` splits its
 * argument at the first `=`, so a driver named `a=b` turned
 * `-c filter.a=b.clean=` into a different key and the real one ran. Env keys
 * carry the name verbatim. Null if an existing count is malformed.
 */
export function filterEnv(keys: readonly string[], base: NodeJS.ProcessEnv): NodeJS.ProcessEnv | null {
    if (!keys.length) return base
    const raw = base.GIT_CONFIG_COUNT
    if (raw !== undefined && raw !== "" && !/^\d+$/.test(raw)) return null
    let n = raw ? Number(raw) : 0
    const env: NodeJS.ProcessEnv = { ...base }
    for (const k of keys) {
        env[`GIT_CONFIG_KEY_${n}`] = k
        env[`GIT_CONFIG_VALUE_${n}`] = k.endsWith(".required") ? "false" : ""
        n++
    }
    env.GIT_CONFIG_COUNT = String(n)
    return env
}

/** Read-only queries never fetch, prompt, or open any transport. */
function readEnv(base: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
    return { ...(base ?? process.env), GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "" }
}

function refused(): ExecFileException {
    return Object.assign(new Error(FILTER_REFUSED), { code: "EFILTER" }) as unknown as ExecFileException
}

/**
 * execFile for git. Same callback contract as execFile (string stdout/stderr);
 * when git is missing the callback gets an ENOENT error asynchronously, as a
 * real spawn failure would, and nothing is spawned. Arguments go through
 * hardenedArgs(). status/diff first ask config which filter drivers the repo
 * defines and blank them; they fail closed if that query fails (exit 1 = none
 * defined) or filterScan() cannot represent a driver exactly.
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
    const env = read ? readEnv(opts.env) : opts.env
    const run = (runEnv: NodeJS.ProcessEnv | undefined): void => {
        execFile(bin, hardenedArgs(args), { ...opts, env: runEnv }, (err, stdout, stderr) =>
            cb(err, String(stdout ?? ""), String(stderr ?? ""))
        )
    }
    if (!RUNS_FILTERS.has(args[0])) {
        run(env)
        return
    }
    const query = [...READ_ONLY_GIT_CONFIG, "config", "-z", "--show-scope", "--get-regexp", "^filter\\."]
    execFile(bin, query, { ...opts, env, encoding: "buffer" }, (err, stdout, stderr) => {
        if (err && err.code !== 1) {
            cb(err, "", String(stderr ?? ""))
            return
        }
        const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? ""), "utf8")
        const scan = err ? ({ ok: true, keys: [] } as FilterScan) : filterScan(out)
        const runEnv = scan.ok ? filterEnv(scan.keys, env ?? process.env) : null
        if (!runEnv) {
            cb(refused(), "", FILTER_REFUSED)
            return
        }
        if (!scan.ok || !scan.keys.length) {
            run(runEnv)
            return
        }
        configEnvSupported(bin, env, (yes) => {
            if (yes) run(runEnv)
            else cb(refused(), "", FILTER_REFUSED)
        })
    })
}

const configEnvCache = new Map<string, boolean>()

/**
 * Does this git honour GIT_CONFIG_COUNT? Added in git 2.31; an older git
 * ignores it silently, so the blanking would fail open. Asked once per binary
 * with a sentinel key and remembered. Only a definite "yes" counts.
 */
export function configEnvSupported(bin: string, base: NodeJS.ProcessEnv | undefined, done: (yes: boolean) => void): void {
    const known = configEnvCache.get(bin)
    if (known !== undefined) {
        process.nextTick(() => done(known))
        return
    }
    const env = filterEnv([], base ?? process.env) ?? {}
    const count = env.GIT_CONFIG_COUNT && /^\d+$/.test(env.GIT_CONFIG_COUNT) ? Number(env.GIT_CONFIG_COUNT) : 0
    const probeEnv = {
        ...env,
        GIT_CONFIG_COUNT: String(count + 1),
        [`GIT_CONFIG_KEY_${count}`]: "devdeck.configenvprobe",
        [`GIT_CONFIG_VALUE_${count}`]: "yes"
    }
    execFile(
        bin,
        [...READ_ONLY_GIT_CONFIG, "config", "--get", "devdeck.configenvprobe"],
        { env: probeEnv, timeout: 4000, windowsHide: true },
        (err, stdout) => {
            const yes = !err && String(stdout ?? "").trim() === "yes"
            // A timeout or spawn failure is not an answer; ask again next time.
            if (!err || (err as ExecFileException).code === 1) configEnvCache.set(bin, yes)
            done(yes)
        }
    )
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
