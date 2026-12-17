import { git as realGit, type GitRun } from "./worktrees"
import { defaultBranch } from "./worktreeHousekeeping"

/**
 * The files a working tree has touched: uncommitted changes plus whatever its
 * branch changed since it left the default branch. Read by the Board's
 * collision warning, which compares two running cards' lists.
 *
 * Paths are repo-root-relative with forward slashes, as git prints them, so two
 * worktrees of one repo produce comparable strings.
 */

/**
 * A ceiling on the IPC payload, set far above any real agent's edit set so the
 * comparison in the renderer sees every file in practice. Past it the list is
 * marked `clipped`: an overlap inside the first MAX_TOUCHED is still found, one
 * past it is not, and the flag says so.
 */
export const MAX_TOUCHED = 50_000

/**
 * Paths out of `git status --porcelain -z`. Pure.
 *
 * `-z` because the plain format quotes and escapes unusual names, and an
 * escaped name never equals the same file from `diff --name-only -z`. A rename
 * or copy record is followed by an extra NUL field holding the ORIGINAL path,
 * which is consumed and dropped: the file now lives at the new name.
 */
export function parseStatusZ(out: string): string[] {
    const fields = out.split("\0")
    const paths: string[] = []
    for (let i = 0; i < fields.length; i++) {
        const f = fields[i]
        if (f.length < 4) continue
        const xy = f.slice(0, 2)
        paths.push(f.slice(3))
        if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") i++
    }
    return paths
}

/** Paths out of `git diff --name-only -z`. Pure. */
export function parseNamesZ(out: string): string[] {
    return out.split("\0").filter((f) => f.length > 0)
}

export interface Touched {
    /** False when git status did not answer: the list is unknown, not empty. */
    ok: boolean
    files: string[]
    /** True when the list hit MAX_TOUCHED and is incomplete. */
    clipped?: boolean
}

export async function touchedFiles(cwd: string, git: GitRun = realGit): Promise<Touched> {
    const status = await git(cwd, ["status", "--porcelain", "-z", "--untracked-files=all"])
    if (!status.ok) return { ok: false, files: [] }
    const set = new Set(parseStatusZ(status.stdout))
    // The branch's own commits. Three dots = since the merge-base, so commits
    // that landed on the default branch after this one forked are not counted
    // as this card's edits. A failure here is not fatal: the uncommitted half
    // is still true, and a fresh branch has no commits of its own anyway.
    const base = await defaultBranch(cwd, git)
    if (base) {
        // `base` is validated by defaultBranch; --end-of-options is the second
        // lock, so even a name that got past it is a revision, not `--output=`.
        const diff = await git(cwd, ["diff", "--name-only", "-z", "--end-of-options", `${base}...HEAD`])
        if (diff.ok) for (const f of parseNamesZ(diff.stdout)) set.add(f)
    }
    const all = [...set]
    if (all.length > MAX_TOUCHED) return { ok: true, files: all.slice(0, MAX_TOUCHED), clipped: true }
    return { ok: true, files: all }
}
