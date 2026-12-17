import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** Run real git synchronously in `cwd`. Test helper. */
export const g = (cwd: string, ...a: string[]): string =>
    execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" })

/** A throwaway repo on `main` with one commit and `.gitignore` = node_modules, .env. */
export function tempRepo(prefix = "dd-r5c-"): string {
    const d = mkdtempSync(join(tmpdir(), prefix))
    g(d, "init", "-q", "-b", "main")
    writeFileSync(join(d, ".gitignore"), "node_modules\n.env\n")
    g(d, "add", ".gitignore")
    g(d, "commit", "-q", "-m", "init")
    return d
}
