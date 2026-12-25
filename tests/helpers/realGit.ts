import { execFileSync } from "node:child_process"
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** Run real git synchronously in `cwd`. Test helper. */
export const g = (cwd: string, ...a: string[]): string =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" })

/**
 * A throwaway repo on `main` with one commit and `.gitignore` = node_modules, .env.
 *
 * The path is returned in git's own spelling. On the GitHub Windows runner
 * `tmpdir()` is an 8.3 short path (`C:\Users\RUNNER~1\...`), while git reports
 * worktrees by their long path. The removal code matches the path it is given
 * against git's list by string on purpose (it is an address, never a folder to
 * trust), so a short-spelled fixture matched nothing and every real-git removal
 * test failed on CI only. `realpathSync.native` expands the short name.
 */
export function tempRepo(prefix = "dd-r5c-"): string {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
    g(d, "init", "-q", "-b", "main")
    writeFileSync(join(d, ".gitignore"), "node_modules\n.env\n")
    g(d, "add", ".gitignore")
    g(d, "commit", "-q", "-m", "init")
    return d
}
