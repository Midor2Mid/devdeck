import { existsSync } from "fs"
import { delimiter, isAbsolute, posix, win32 } from "path"

let cached: string | undefined

/**
 * `name` resolved against absolute PATH entries only, or null. Never the cwd.
 *
 * A bare name handed to execFile/spawn is looked up in the spawn's cwd before
 * PATH on Windows (unless NoDefaultCurrentDirectoryInExePath is set), so a
 * folder we do not control could choose the binary. Relative and empty PATH
 * entries resolve against that same cwd, so they are skipped too, as are
 * Windows root-relative ones (`\bin`), which take the cwd's drive.
 */
export function findOnPath(
    name: string,
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
    exists: (p: string) => boolean = existsSync
): string | null {
    const file = platform === "win32" ? `${name}.exe` : name
    const pathVar = env.PATH ?? env.Path ?? ""
    for (const dir of pathVar.split(platform === "win32" ? ";" : delimiter)) {
        // Windows PATH entries may be quoted; strip before judging them.
        const d = dir.replace(/^"|"$/g, "")
        if (!d) continue
        if (platform === "win32" ? !/^([a-z]:[\\/]|[\\/]{2})/i.test(d) : !isAbsolute(d)) continue
        const p = platform === "win32" ? win32.join(d, file) : posix.join(d, file)
        if (exists(p)) return p
    }
    return null
}

/**
 * The absolute path of the git executable, found on PATH only.
 *
 * Spawning bare `"git"` with `cwd` set to a project lets Windows (and libuv's
 * own search) pick up a `git.exe` planted in that project's folder before the
 * real one. Resolving from absolute PATH entries only closes that: a
 * repository can never choose which binary runs. Returns null when PATH has
 * no git - callers must not fall back to a bare name (use gitExec.ts, which
 * refuses instead).
 */
export function gitBin(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
    exists: (p: string) => boolean = existsSync
): string | null {
    if (cached !== undefined && env === process.env) return cached
    const found = findOnPath("git", env, platform, exists)
    // Only a hit is cached: a miss is re-checked, so installing git does not
    // need an app restart to be seen.
    if (env === process.env && found) cached = found
    return found
}

/**
 * Environment for read-only git queries against a repository we did not write.
 * No lazy fetch from a partial clone, no credential prompt, no transport at all.
 */
export function readOnlyGitEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    return {
        ...base,
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_ALLOW_PROTOCOL: "",
        LANGUAGE: "C",
        LC_ALL: "C"
    }
}

/** `-c` overrides that keep repo config from running anything during a read. */
export const READ_ONLY_GIT_CONFIG = [
    "-c", "core.fsmonitor=false",
    "-c", "log.showSignature=false",
    "-c", "core.sshCommand=false",
    // diff.submodule=diff in the repo's config makes diff recurse into each
    // submodule, where that submodule's own diff.external runs.
    "-c", "diff.submodule=short"
]
