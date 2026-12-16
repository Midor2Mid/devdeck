/**
 * Which command starts a project's dev server, for the browser's "Start dev
 * server" button.
 *
 * The renderer sends only a project id. The path is looked up in main's own
 * registry (`projects.ts`) so a renderer cannot point this at an arbitrary
 * folder. Exactly one file is read, `<path>/package.json` (bounded by size);
 * the lockfiles are only `stat`ed for existence.
 *
 * The returned `command` is built from fixed strings only (the manager prefix
 * and one of the three script NAMES) - never from a script's body - so nothing
 * from package.json reaches the terminal it is typed into. The user still has to
 * press the button; this only labels it.
 */

import { promises as fsp } from "fs"
import { join, isAbsolute } from "path"
import { listProjects } from "./projects"

/** package.json larger than this is not read. */
export const MAX_PACKAGE_JSON_BYTES = 1024 * 1024

/** First present wins. */
const SCRIPT_ORDER = ["dev", "start", "serve"] as const

/** Lockfile → how that manager runs a script. Checked in this order. */
const LOCKFILES: [string, string][] = [
    ["pnpm-lock.yaml", "pnpm run"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun run"],
    ["bun.lock", "bun run"]
]

/** A dev script and the command line that runs it, e.g. "npm run dev". */
export interface DevCommand {
    script: string
    command: string
}

/**
 * True for paths this module will not touch: UNC (`\\host\share`), device
 * (`\\?\`, `\\.\`) and their forward-slash spellings, and relative paths. A
 * stat under `\\host` is an outbound SMB session (and NTLM handshake) to that
 * host, not a file lookup - see `which.ts` for the measured cost.
 */
export function isNonLocalPath(p: string): boolean {
    return /^[\\/]{2}/.test(p) || !isAbsolute(p)
}

async function exists(file: string): Promise<boolean> {
    try {
        return (await fsp.stat(file)).isFile()
    } catch {
        return false
    }
}

/**
 * The project's dev command, or null when the id is unknown, the path is not
 * local, package.json is missing, over 1 MB or not a JSON object, or none of
 * `dev`/`start`/`serve` is a non-empty string.
 */
export async function readDevCommand(projectId: string): Promise<DevCommand | null> {
    if (typeof projectId !== "string" || !projectId) return null
    const project = listProjects().projects.find((p) => p.id === projectId)
    if (!project || typeof project.path !== "string" || isNonLocalPath(project.path)) return null
    const root = project.path
    const pkgFile = join(root, "package.json")

    let scripts: Record<string, unknown>
    try {
        const st = await fsp.stat(pkgFile)
        if (!st.isFile() || st.size > MAX_PACKAGE_JSON_BYTES) return null
        const text = await fsp.readFile(pkgFile, "utf8")
        // Re-check after reading: the file can grow between stat and read.
        if (Buffer.byteLength(text, "utf8") > MAX_PACKAGE_JSON_BYTES) return null
        const pkg: unknown = JSON.parse(text)
        if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return null
        const s = (pkg as { scripts?: unknown }).scripts
        if (!s || typeof s !== "object" || Array.isArray(s)) return null
        scripts = s as Record<string, unknown>
    } catch {
        return null
    }

    const script = SCRIPT_ORDER.find((name) => {
        const body = Object.prototype.hasOwnProperty.call(scripts, name) ? scripts[name] : undefined
        return typeof body === "string" && body.trim() !== ""
    })
    if (!script) return null

    let runner = "npm run"
    for (const [lock, prefix] of LOCKFILES) {
        if (await exists(join(root, lock))) {
            runner = prefix
            break
        }
    }
    return { script, command: `${runner} ${script}` }
}
