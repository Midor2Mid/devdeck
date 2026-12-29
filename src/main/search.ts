import { execGit } from "./gitExec"
import { existsSync } from "fs"
import { join } from "path"
import { listProjects } from "./projects"
import type { SearchHit, SearchResult } from "../preload/index"
import { SEARCH_PER_PROJECT, SEARCH_TOTAL } from "../shared/searchCaps"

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
    return parseGitGrepCapped(stdout, maxPerProject).hits
}

/** `parseGitGrep`, plus whether the cap cut off a further match. */
export function parseGitGrepCapped(stdout: string, maxPerProject: number): { hits: RawHit[]; capped: boolean } {
    const out: RawHit[] = []
    for (const raw of stdout.split("\n")) {
        if (out.length >= maxPerProject) {
            if (LINE.test(raw)) return { hits: out, capped: true }
            continue
        }
        const m = LINE.exec(raw)
        if (!m) continue
        out.push({
            file: m[1].replace(/\\/g, "/"),
            line: Number(m[2]),
            text: m[3].slice(0, 300)
        })
    }
    return { hits: out, capped: false }
}

const PER_PROJECT = SEARCH_PER_PROJECT
const TOTAL = SEARCH_TOTAL

/** Flags shared by both modes: fixed string, ignore case, line numbers, skip binary. */
const GREP_FLAGS = ["-n", "-I", "-F", "-i", "--no-color"]

/**
 * Why one project could not be searched, in words for the modal's foot, or
 * null when it was. Pure, so every cause is pinned by a test.
 *
 * A failed `git grep` used to resolve to `[]` and render "No matches." - the
 * same as a real zero (ux 2026-12-30 #6). Exit 1 is git's own "no match" and
 * is not a failure; exit 0 with output, or a buffer overflow that still
 * delivered lines, searched something.
 */
export function grepFailure(r: GrepRun): string | null {
    if (r.code === 0 || r.code === 1) return null
    if (r.notFound) return "git not found"
    if (r.killed) return "git timed out"
    if (r.overflow) return null
    return "git couldn't read it"
}

export interface GrepRun {
    code: number
    stdout: string
    /** The 5s timeout killed it. */
    killed?: boolean
    /** No git binary on PATH. */
    notFound?: boolean
    /** Output passed maxBuffer: what arrived is real, and the project is capped. */
    overflow?: boolean
}

/** Run one `git grep` and hand back stdout plus the exit code (0 hit, 1 none, 128 not a repo). */
function runGrep(cwd: string, args: string[]): Promise<GrepRun> {
    return new Promise((resolve) => {
        // Arg array → the query is never shell-interpreted (injection-safe).
        execGit(
            args,
            { cwd, timeout: 5000, windowsHide: true, maxBuffer: 4_000_000 },
            (err, stdout) => {
                const code = err ? (typeof err.code === "number" ? err.code : -1) : 0
                resolve({
                    code,
                    stdout: stdout ?? "",
                    killed: !!err?.killed,
                    notFound: err?.code === "ENOENT",
                    overflow: (err?.code as unknown) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
                })
            }
        )
    })
}

/** One project's answer: its hits, why it could not be searched, and whether its list was cut. */
export interface ProjectGrep {
    hits: SearchHit[]
    /** Set when the project could not be searched; `hits` is then empty. */
    skipped: string | null
    capped: boolean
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
): Promise<ProjectGrep> {
    // Checked first: git's own answer for a missing cwd is a spawn error that
    // reads like a git failure, and "folder not found" is the fact.
    if (!existsSync(project.path)) return { hits: [], skipped: "folder not found", capped: false }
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
    const failed = grepFailure(r)
    if (failed) return { hits: [], skipped: failed, capped: false }
    const parsed = parseGitGrepCapped(r.stdout, PER_PROJECT)
    return {
        hits: parsed.hits.map((h) => ({
            projectId: project.id,
            projectName: project.name,
            file: h.file,
            absPath: join(project.path, h.file),
            line: h.line,
            text: h.text
        })),
        skipped: null,
        capped: parsed.capped || !!r.overflow
    }
}

/**
 * Fold per-project answers into the modal's one result: hits up to the total
 * cap, every project that could not be searched with its reason, and every
 * project whose list was cut. Pure; exported for tests.
 */
export function mergeGreps(
    projects: { name: string }[],
    results: ProjectGrep[],
    total = TOTAL
): SearchResult {
    const all = results.flatMap((r) => r.hits)
    return {
        hits: all.slice(0, total),
        skipped: results.flatMap((r, i) => (r.skipped ? [{ name: projects[i].name, reason: r.skipped }] : [])),
        capped: results.flatMap((r, i) => (r.capped ? [projects[i].name] : [])),
        totalCapped: all.length > total
    }
}

/** Search file contents across every registered project (fixed-string, case-insensitive). */
export async function code(query: string): Promise<SearchResult> {
    const q = query.trim()
    if (q.length < 2) return { hits: [], skipped: [], capped: [], totalCapped: false }
    const projects = listProjects().projects
    const results = await Promise.all(projects.map((p) => grepProject(p, q)))
    return mergeGreps(projects, results)
}
