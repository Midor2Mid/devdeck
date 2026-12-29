import { win32 } from "path"
import { isLocalDrivePath } from "./gitBash"

/**
 * `%SystemRoot%\System32\<name>.exe`, or null (audit2 security finding 2).
 *
 * tasklist, netstat and taskkill were spawned by bare name, which Windows
 * looks up in the cwd first - main's cwd, wherever the app was started from.
 * They only ever live in System32, so name that folder outright, the same way
 * regExePath does for reg.exe. Null off Windows and when the Windows directory
 * is not a local drive path; callers then treat the tool as unavailable.
 */
export function system32Exe(
    name: "tasklist" | "netstat" | "taskkill" | "reg",
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform
): string | null {
    if (platform !== "win32") return null
    const root = env.SystemRoot || env.windir || "C:\\Windows"
    if (!isLocalDrivePath(root)) return null
    return win32.join(root, "System32", `${name}.exe`)
}
