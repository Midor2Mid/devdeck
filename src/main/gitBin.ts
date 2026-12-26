import { existsSync } from "fs"
import { delimiter, isAbsolute, join } from "path"

let cached: string | null | undefined

/**
 * The absolute path of the git executable, found on PATH only.
 *
 * Spawning bare `"git"` with `cwd` set to a project lets Windows (and libuv's
 * own search) pick up a `git.exe` / `git.cmd` planted in that project's folder
 * before the real one. Resolving once, from absolute PATH entries only, closes
 * that: a repository can never choose which binary runs. Returns null when
 * PATH has no git - callers must not fall back to a bare name.
 */
export function gitBin(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
    exists: (p: string) => boolean = existsSync
): string | null {
    if (cached !== undefined && env === process.env) return cached
    const names = platform === "win32" ? ["git.exe"] : ["git"]
    const pathVar = env.PATH ?? env.Path ?? ""
    let found: string | null = null
    for (const dir of pathVar.split(delimiter)) {
        // Relative or empty entries resolve against the cwd - exactly the hole.
        // Windows PATH entries may be quoted; strip before judging them.
        const d = dir.replace(/^"|"$/g, "")
        if (!d || !isAbsolute(d)) continue
        for (const n of names) {
            const p = join(d, n)
            if (exists(p)) {
                found = p
                break
            }
        }
        if (found) break
    }
    if (env === process.env) cached = found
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
    "-c", "core.sshCommand=false"
]
