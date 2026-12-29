import { useEffect, useState } from "react"

// Detects a project's canonical "start" command by sniffing files in its root,
// so the topbar can offer a one-click Run. Deliberately minimal — the three
// project shapes DevDeck's owner works in — and every command is a fixed literal
// (never interpolated from repo contents), so there's no injection surface the
// way TaskRunner's `npm run <script>` has.
export interface RunConfig {
    /** Shell command to run in a fresh terminal. */
    command: string
    /** Project type, for the tooltip / future per-type behaviour. */
    type: "node" | "dotnet" | "go"
}

// From all the .csproj files in a repo, guess the startup project to run.
// `dotnet run` at the root fails when the runnable project lives in a subfolder
// (the common src/*/Foo.Api.csproj layout) or when the root only has a .sln, so
// we resolve a specific --project. Skips test/library projects and prefers a
// web/api-looking one; ties break toward shallower, shorter paths.
export function pickStartupProject(csprojs: string[]): string | undefined {
    if (csprojs.length === 0) return undefined
    const nonTest = csprojs.filter((f) => !/test|spec/i.test(f))
    const pool = nonTest.length ? nonTest : csprojs
    const isLib = /\.(core|infra|infrastructure|common|shared|domain|data|abstractions|contracts|models?|entities|dto)\.csproj$/i
    const score = (f: string): number => {
        const n = f.toLowerCase()
        let s = 0
        if (n.includes("webapi")) s += 40
        else if (/(^|[./\\])api[./\\]/.test(n) || n.includes(".api.")) s += 30
        else if (/web|server|host|\bapp\b/.test(n)) s += 20
        if (isLib.test(f)) s -= 25
        s -= f.split(/[/\\]/).length // shallower wins
        s -= f.length / 200 // shorter breaks ties
        return s
    }
    return [...pool].sort((a, b) => score(b) - score(a))[0]
}

async function dotnetCommand(path: string): Promise<string> {
    try {
        const csprojs = (await window.api.fs.allFiles(path)).filter((f) =>
            f.toLowerCase().endsWith(".csproj")
        )
        const pick = pickStartupProject(csprojs)
        if (pick) return `dotnet run --project "${pick}"`
    } catch {
        /* couldn't scan — fall back to plain dotnet run */
    }
    return "dotnet run"
}

/**
 * What one look at a project's root found: the Run command, plus the npm
 * scripts the launcher needs to decide which "npm run X" cards are real.
 *
 * `scripts` has three states, kept apart on purpose:
 *   - `"absent"` - there is no package.json, so no npm script exists here;
 *   - `null`     - there is one, but it would not parse (mid-edit trailing
 *                  comma), so which scripts exist is unknown;
 *   - an array   - the names under `scripts`.
 */
export interface ProjectScan {
    run: RunConfig | null
    scripts: readonly string[] | null | "absent"
}

/**
 * The one detector behind both the topbar's Run button and the empty
 * terminal's launch cards. They used to disagree: Run said "No start command
 * found" while the cards beside it offered `npm run dev` on a folder with no
 * package.json. Null when the folder could not be listed at all - that is not
 * evidence about its contents, so callers must not hide anything on it.
 */
export async function scanProject(path: string): Promise<ProjectScan | null> {
    let names: string[] = []
    try {
        names = (await window.api.fs.readDir(path)).map((e) => e.name.toLowerCase())
    } catch {
        return null
    }
    const hasSln = names.some((n) => n.endsWith(".sln"))
    const hasCsproj = names.some((n) => n.endsWith(".csproj"))
    const hasPkg = names.includes("package.json")

    let scripts: ProjectScan["scripts"] = "absent"
    if (hasPkg) {
        try {
            const { content: txt } = await window.api.fs.read(path + "/package.json")
            const s = (JSON.parse(txt) as { scripts?: unknown }).scripts
            scripts =
                s && typeof s === "object" && !Array.isArray(s)
                    ? Object.entries(s as Record<string, unknown>)
                          .filter(([, body]) => typeof body === "string" && body.trim() !== "")
                          .map(([name]) => name)
                    : []
        } catch {
            // Unreadable / malformed package.json. Try the other project types
            // first, but remember it - a package.json we can't parse is still a
            // Node repo.
            scripts = null
        }
    }

    // A solution file is the strongest signal of a .NET-primary repo — prefer it
    // even when a package.json is also present (common: a C# backend with a small
    // front-end / JS tooling), so we don't offer `npm run dev` for a .NET project.
    if (hasSln) return { run: { command: await dotnetCommand(path), type: "dotnet" }, scripts }

    // Node / JS — prefer a `dev` script (the usual watch/serve entry), else
    // `npm start`, but only when it would run something: a `start` script, or
    // npm's own default for it (`node server.js`). Offering it on a package.json
    // with neither put a command on the Run card that the project does not have.
    if (Array.isArray(scripts)) {
        if (scripts.includes("dev")) return { run: { command: "npm run dev", type: "node" }, scripts }
        if (scripts.includes("start") || names.includes("server.js"))
            return { run: { command: "npm start", type: "node" }, scripts }
    }

    // .NET project file(s) but no solution — resolve the startup --project too.
    if (hasCsproj) return { run: { command: await dotnetCommand(path), type: "dotnet" }, scripts }
    // Go — a module at the root.
    if (names.includes("go.mod")) return { run: { command: "go run .", type: "go" }, scripts }
    // No other signal, but there *is* a package.json we couldn't parse: offer the
    // conventional target rather than disabling Run and reporting "no runnable
    // project type" — npm will then name the manifest error in the terminal,
    // which points at the real problem instead of hiding it.
    if (scripts === null) return { run: { command: "npm start", type: "node" }, scripts }
    return { run: null, scripts }
}

/** Exported for unit tests; UI consumers should use `useRunConfig`. */
export async function detectRun(path: string): Promise<RunConfig | null> {
    return (await scanProject(path))?.run ?? null
}

/**
 * The npm script a command line runs, or null when it is not a package-script
 * invocation at all (`claude`, `cargo test`, `go run .`). Only the plain forms
 * are recognised - `npm run X`, `npm test`/`npm t`, `npm start`, and the
 * pnpm/yarn/bun equivalents; anything with extra words after the script name
 * is still matched on the name, since `npm run dev -- --port 4000` needs `dev`.
 */
export function npmScriptOf(command: string): string | null {
    const words = command.trim().split(/\s+/)
    const [tool, verb, name] = words
    if (!tool) return null
    const t = tool.toLowerCase()
    if (t === "npm") {
        if (verb === "run" || verb === "run-script") return name && !name.startsWith("-") ? name : null
        if (verb === "test" || verb === "t" || verb === "tst") return "test"
        if (verb === "start") return "start"
        return null
    }
    if (t === "pnpm" || t === "yarn" || t === "bun") {
        if (verb === "run") return name && !name.startsWith("-") ? name : null
        if (verb === "test" || verb === "start") return verb
        // `yarn dev` / `pnpm dev` run the script directly. bun does not (`bun
        // dev` is a file lookup), and a verb starting with "-" is a flag.
        if (t !== "bun" && verb && !verb.startsWith("-") && !PM_BUILTINS.has(verb)) return verb
        return null
    }
    return null
}

/** pnpm/yarn subcommands that are not a script name. */
const PM_BUILTINS = new Set([
    "add", "install", "i", "remove", "rm", "up", "upgrade", "update", "dlx", "exec", "create",
    "init", "link", "unlink", "list", "ls", "outdated", "publish", "why", "audit", "config", "cache",
    "global", "info", "pack", "patch", "import", "store", "workspace", "workspaces", "set", "x"
])

/**
 * Whether a launch card running `command` belongs in this project.
 *
 * A command that is not an npm script always shows - DevDeck has no evidence
 * about it. An npm-script card shows only when the scan PROVES the script is
 * there, or when the folder could not be read at all (`null`): hiding on no
 * evidence would be a claim as false as the one this fixes.
 *
 * An unparsable package.json is different: the folder WAS read, and no script
 * in it can run until the file parses - `npm run build` would fail on the
 * manifest whatever it says. Offering Build there named a script nobody could
 * see was in the file. Run keeps `npm start` for that case (see scanProject),
 * where npm's own error names the broken manifest.
 *
 * `undefined` is "not scanned yet" and hides script cards, so a project switch
 * does not flash cards that are about to disappear.
 */
export function commandFitsProject(command: string, scan: ProjectScan | null | undefined): boolean {
    const script = npmScriptOf(command)
    if (script === null) return true
    if (scan === undefined) return false
    if (scan === null) return true
    if (scan.scripts === null || scan.scripts === "absent") return false
    return scan.scripts.includes(script)
}

/**
 * The scan for `path`: undefined while it runs, null when the folder could not
 * be read, else what it found. Re-scans when the path changes.
 */
export function useProjectScan(path: string | undefined): ProjectScan | null | undefined {
    const [state, setState] = useState<{ path: string | undefined; scan: ProjectScan | null | undefined }>({
        path: undefined,
        scan: undefined
    })
    useEffect(() => {
        let alive = true
        if (!path) return
        scanProject(path).then((r) => {
            if (alive) setState({ path, scan: r })
        })
        return () => {
            alive = false
        }
    }, [path])
    // Keyed by path, so the previous project's answer is never shown for this one.
    return state.path === path ? state.scan : undefined
}

// Re-detects whenever the active project's path changes. Returns null until a
// runnable type is found (the topbar hides the button in that case).
export function useRunConfig(path: string | undefined): RunConfig | null {
    const [cfg, setCfg] = useState<RunConfig | null>(null)
    useEffect(() => {
        let alive = true
        if (!path) {
            setCfg(null)
            return
        }
        detectRun(path).then((r) => {
            if (alive) setCfg(r)
        })
        return () => {
            alive = false
        }
    }, [path])
    return cfg
}

/**
 * Why the topbar's Run is off, in words a stranger can read (DESIGN.md,
 * Disabled controls: the identity AND the reason).
 *
 * Three answers for three facts. With no project open the old sentence -
 * "no dev or start script in package.json ... here" - described the contents
 * of a folder nobody had opened, on the first Tab stop of an empty app
 * (ux 2026-12-30 #5). A `missing` folder gets its own sentence; anything else
 * is a claim about the folder DevDeck actually looked in.
 */
export function runOffReason(hasProject: boolean, folder: string | undefined): string {
    if (!hasProject) return "Open a project first - Run starts its dev script."
    if (folder === "missing") return "This project's folder isn't there right now."
    return "Nothing to start: no dev or start script in package.json, and no .sln/.csproj or go.mod here. Other scripts are under Scripts in the bottom bar."
}
