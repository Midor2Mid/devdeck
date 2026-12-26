import { spawnSync } from "child_process"
import { realpathSync, statSync } from "fs"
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
        if (!r || !isLocalDrivePath(r) || seen.has(k)) return false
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

/**
 * True only for a local drive-letter path (`C:\...`, `C:/...`). UNC
 * (`\\server\share`), device (`\\?\`, `\\.\`) and relative paths are refused
 * BEFORE anything touches the filesystem: a stat of a UNC path makes Windows
 * authenticate to that host, which hands it the user's NTLM credentials.
 */
export function isLocalDrivePath(p: string): boolean {
    if (/^[\\/]{2}/.test(p)) return false
    return /^[a-z]:[\\/]/i.test(p)
}

/**
 * reg.exe by absolute path under the Windows directory, never a bare "reg":
 * a bare name is searched for in the cwd and on PATH, where something else
 * called reg.exe could be run instead. Null when the Windows directory itself
 * is not a local drive path - then the registry is simply not consulted.
 */
export function regExePath(env: NodeJS.ProcessEnv = process.env): { exe: string; cwd: string } | null {
    const root = env.SystemRoot || env.windir || "C:\\Windows"
    if (!isLocalDrivePath(root)) return null
    const cwd = win32.join(root, "System32")
    return { exe: win32.join(cwd, "reg.exe"), cwd }
}

function registryRoots(): string[] {
    const reg = regExePath()
    if (!reg) return []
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
            const r = spawnSync(reg.exe, ["query", key, "/v", "InstallPath"], {
                cwd: reg.cwd,
                encoding: "utf8",
                windowsHide: true,
                timeout: 3000
            })
            if (r.status === 0 && r.stdout) out.push(...parseRegInstallPath(r.stdout).filter(isLocalDrivePath))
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
export function gitBashProblem(
    p: unknown,
    exists: (p: string) => boolean = isFile,
    realpath: (p: string) => string | null = realpathOrNull
): string | null {
    if (typeof p !== "string" || !p.trim()) return "No path set."
    const path = p.trim()
    // Checked before any fs access (see isLocalDrivePath): a network or device
    // path is refused with a fixed sentence and never stat'ed.
    if (/^[\\/]{2}/.test(path)) return "Network and device paths aren't allowed. Use a path on a local drive."
    // A relative path resolves against whatever the cwd is.
    if (!isLocalDrivePath(path)) return "Use a full path, like C:\\Program Files\\Git\\bin\\bash.exe."
    if (win32.basename(path).toLowerCase() !== "bash.exe") return "That isn't bash.exe."
    // Judged on the canonical path, not the text typed (audit2 security
    // finding 3): `System32\..\System32`, `System32.` (Windows drops trailing
    // dots) and an 8.3 or symlinked spelling all name WSL's launcher.
    const real = realpath(path)
    if (isWslBash(path) || (real !== null && isWslBash(real))) return "That is WSL's bash, not Git Bash."
    // An 8.3 segment realpath could not expand cannot be judged above.
    if (real === null && canonical(path).split("\\").some((seg) => /~\d+$/.test(seg)))
        return "Use the full path, not a short (8.3) name."
    if (!exists(path)) return "No file there."
    return null
}

/** Resolved, separators unified, trailing dots/spaces dropped per segment (as Win32 does), lower-cased. */
function canonical(p: string): string {
    return win32
        .resolve(p)
        .split("\\")
        .map((seg, i) => (i === 0 ? seg : seg.replace(/[. ]+$/, "")))
        .join("\\")
        .toLowerCase()
}

function isWslBash(p: string): boolean {
    return /\\windows\\(system32|sysnative)$/.test(win32.dirname(canonical(p)))
}

/** The file's real long-name path (expands 8.3 names and links), or null when it cannot be read. */
function realpathOrNull(p: string): string | null {
    try {
        return realpathSync.native(p)
    } catch {
        return null
    }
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
    const exists = deps.exists ?? isFile
    const gitExe = deps.gitExe !== undefined ? deps.gitExe : gitBin()
    const env = deps.env ?? process.env
    const firstUsable = (roots: string[]): string | null => {
        for (const root of roots) {
            const p = win32.join(root, "bin", "bash.exe")
            if (gitBashProblem(p, exists) === null) return p
        }
        return null
    }
    // PATH's git first; the registry is only asked (a child process) when
    // PATH did not answer.
    let found = firstUsable(gitRootCandidates({ gitExe, registryRoots: [], env }).slice(0, gitExe ? 1 : 0))
    if (!found) found = firstUsable(gitRootCandidates({ gitExe, registryRoots: (deps.registryRoots ?? registryRoots)(), env }))
    if (!injected) cached = found
    return found
}
