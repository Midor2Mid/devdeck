import { spawnSync } from "child_process"
import { statSync } from "fs"
import { win32 } from "path"
import { gitBin } from "./gitBin"

/**
 * Where Git for Windows' bash.exe is on this machine (audit2 TERMINAL-3).
 *
 * The Git Bash shell used to be the fixed path `C:\Program Files\Git\bin\
 * bash.exe`, so a Git installed anywhere else - `D:\Working Tools\Git` on the
 * machine the audit ran on - produced "File not found" from a menu entry that
 * offered it anyway. Git's own location is knowable: the git.exe on PATH sits
 * in `<root>\cmd` (or `<root>\bin`, `<root>\mingw64\bin`), and the installer
 * records `<root>` in the registry. bash.exe is `<root>\bin\bash.exe`.
 *
 * Never `C:\Windows\System32\bash.exe`: that is WSL's launcher, a different
 * shell with a different filesystem, which a bare `where bash` would find first.
 */

/** Install roots, in the order they are trusted: PATH's git, then the installer's record, then the defaults. */
export function gitRootCandidates(opts: {
    gitExe: string | null
    registryRoots: string[]
    env: NodeJS.ProcessEnv
}): string[] {
    const roots: string[] = []
    if (opts.gitExe) {
        // <root>\cmd\git.exe, <root>\bin\git.exe, <root>\mingw64\bin\git.exe
        let dir = win32.dirname(opts.gitExe)
        const leaf = win32.basename(dir).toLowerCase()
        if (leaf === "cmd" || leaf === "bin") dir = win32.dirname(dir)
        if (win32.basename(dir).toLowerCase() === "mingw64") dir = win32.dirname(dir)
        roots.push(dir)
    }
    roots.push(...opts.registryRoots)
    for (const base of [opts.env.ProgramFiles, opts.env["ProgramFiles(x86)"], opts.env.ProgramW6432]) {
        if (base) roots.push(win32.join(base, "Git"))
    }
    if (opts.env.LOCALAPPDATA) roots.push(win32.join(opts.env.LOCALAPPDATA, "Programs", "Git"))
    // De-duplicated case-insensitively: Windows paths are.
    const seen = new Set<string>()
    return roots.filter((r) => {
        const k = r.toLowerCase().replace(/[\\/]+$/, "")
        if (!r || seen.has(k)) return false
        seen.add(k)
        return true
    })
}

/** The `InstallPath` values `reg query` printed. */
export function parseRegInstallPath(stdout: string): string[] {
    const out: string[] = []
    for (const line of stdout.split(/\r?\n/)) {
        const m = /^\s*InstallPath\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i.exec(line)
        if (m) out.push(m[1])
    }
    return out
}

function registryRoots(): string[] {
    const keys = [
        "HKLM\\SOFTWARE\\GitForWindows",
        "HKCU\\SOFTWARE\\GitForWindows",
        "HKLM\\SOFTWARE\\WOW6432Node\\GitForWindows"
    ]
    const out: string[] = []
    for (const key of keys) {
        try {
            // reg.exe, not PowerShell: the AV on the author's machine kills
            // powershell.exe children, and this runs at startup.
            const r = spawnSync("reg", ["query", key, "/v", "InstallPath"], {
                encoding: "utf8",
                windowsHide: true,
                timeout: 3000
            })
            if (r.status === 0 && r.stdout) out.push(...parseRegInstallPath(r.stdout))
        } catch {
            /* no reg.exe, or the key is absent - the other sources still count */
        }
    }
    return out
}

const isFile = (p: string): boolean => {
    try {
        return statSync(p).isFile()
    } catch {
        return false
    }
}

/**
 * Why a Git Bash path cannot be used, or null when it can. The same check for
 * a detected path and for one the user typed into Settings, so the two cannot
 * disagree about what counts.
 */
export function gitBashProblem(p: unknown, exists: (p: string) => boolean = isFile): string | null {
    if (typeof p !== "string" || !p.trim()) return "No path set."
    const path = p.trim()
    // A drive or UNC path: a relative one resolves against whatever the cwd is.
    if (!/^([a-z]:[\\/]|\\\\)/i.test(path)) return "Use a full path, like C:\\Program Files\\Git\\bin\\bash.exe."
    if (win32.basename(path).toLowerCase() !== "bash.exe") return "That isn't bash.exe."
    const dir = win32.dirname(path).toLowerCase().replace(/\//g, "\\")
    if (/\\windows\\(system32|sysnative)$/.test(dir)) return "That is WSL's bash, not Git Bash."
    if (!exists(path)) return "No file there."
    return null
}

let cached: string | null | undefined

/** The first usable `<root>\bin\bash.exe`, or null. Cached: the install does not move while the app runs. */
export function detectGitBash(
    deps: {
        platform?: NodeJS.Platform
        gitExe?: string | null
        registryRoots?: () => string[]
        env?: NodeJS.ProcessEnv
        exists?: (p: string) => boolean
    } = {}
): string | null {
    const injected = Object.keys(deps).length > 0
    if (!injected && cached !== undefined) return cached
    const platform = deps.platform ?? process.platform
    if (platform !== "win32") return null
    const roots = gitRootCandidates({
        gitExe: deps.gitExe !== undefined ? deps.gitExe : gitBin(),
        registryRoots: (deps.registryRoots ?? registryRoots)(),
        env: deps.env ?? process.env
    })
    const exists = deps.exists ?? isFile
    let found: string | null = null
    for (const root of roots) {
        const p = win32.join(root, "bin", "bash.exe")
        if (gitBashProblem(p, exists) === null) {
            found = p
            break
        }
    }
    if (!injected) cached = found
    return found
}
