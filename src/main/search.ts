import { execFile } from "child_process"
import { join } from "path"
import { listProjects } from "./projects"
import type { SearchHit } from "../preload/index"

export interface RawHit {
    file: string
    line: number
    text: string
}

const LINE = /^(.+?):(\d+):(.*)$/

/**
 * Parse `git grep -n` output (`path:line:text` per line) into raw hits. The path
 * pattern is non-greedy so a colon inside the matched text is preserved. Skips
 * blank/malformed lines, normalizes `\`→`/`, clamps text, and stops at the cap.
 */
export function parseGitGrep(stdout: string, maxPerProject: number): RawHit[] {
    const out: RawHit[] = []
    for (const raw of stdout.split("\n")) {
        if (out.length >= maxPerProject) break
        const m = LINE.exec(raw)
        if (!m) continue
        out.push({
            file: m[1].replace(/\\/g, "/"),
            line: Number(m[2]),
            text: m[3].slice(0, 300)
        })
    }
    return out
}

const PER_PROJECT = 50
const TOTAL = 300

/** Flags shared by both modes: fixed string, ignore case, line numbers, skip binary. */
const GREP_FLAGS = ["-n", "-I", "-F", "-i", "--no-color"]

/** Run one `git grep` and hand back stdout plus the exit code (0 hit, 1 none, 128 not a repo). */
function runGrep(cwd: string, args: string[]): Promise<{ code: number; stdout: string }> {
    return new Promise((resolve) => {
        // Arg array → the query is never shell-interpreted (injection-safe).
        execFile(
            "git",
            args,
            { cwd, timeout: 5000, windowsHide: true, maxBuffer: 4_000_000 },
            (err, stdout) => {
                const code = err ? (typeof err.code === "number" ? err.code : -1) : 0
                resolve({ code, stdout: stdout ?? "" })
            }
        )
    })
}

/**
 * Search one project. `--untracked` makes a repo's never-committed files
 * searchable too (plain `git grep` only sees tracked ones, so a new file was
 * invisible); ignored files stay out. A folder that is not a repo (exit 128)
 * falls back to `--no-index`, which still honours any .gitignore it finds.
 * Exported for tests.
 */
export async function grepProject(
    project: { id: string; name: string; path: string },
    query: string
): Promise<SearchHit[]> {
    let r = await runGrep(project.path, ["grep", "--untracked", ...GREP_FLAGS, "-e", query])
    if (r.code === 128) {
        r = await runGrep(project.path, [
            "grep",
            "--no-index",
            "--exclude-standard",
            ...GREP_FLAGS,
            "-e",
            query
        ])
    }
    // Exit 1 (no matches) or any error leaves stdout empty: return nothing.
    if (!r.stdout) return []
    return parseGitGrep(r.stdout, PER_PROJECT).map((h) => ({
        projectId: project.id,
        projectName: project.name,
        file: h.file,
        absPath: join(project.path, h.file),
        line: h.line,
        text: h.text
    }))
}

/** Search file contents across every registered project (fixed-string, case-insensitive). */
export async function code(query: string): Promise<SearchHit[]> {
    const q = query.trim()
    if (q.length < 2) return []
    const projects = listProjects().projects
    const results = await Promise.all(projects.map((p) => grepProject(p, q)))
    return results.flat().slice(0, TOTAL)
}
