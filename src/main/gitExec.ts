import { execFile, spawn } from "child_process"
import type {
    ChildProcessWithoutNullStreams,
    ExecFileException,
    ExecFileOptions,
    SpawnOptionsWithoutStdio
} from "child_process"
import { gitBin } from "./gitBin"

/**
 * The ONLY way main runs git (audit2 security finding 1).
 *
 * A bare `"git"` handed to execFile/spawn is searched for in the spawn's cwd
 * before PATH - and the cwd is usually a project folder, i.e. a repository
 * someone else wrote. A clone carrying `git.exe` at its root ran that binary
 * the moment the project opened (the status poll needs no click). It went
 * unnoticed because the author's machine sets NoDefaultCurrentDirectoryInExePath;
 * a beta user's does not. The same applies with no cwd: main's own cwd.
 *
 * So git is spawned only by the absolute path gitBin() found on absolute PATH
 * entries. When there is none we refuse - there is deliberately no fallback
 * to the bare name, because the fallback IS the hole. tests/noBareSpawn.test.ts
 * scans src/main so a bare-name git spawn cannot creep back in.
 */
export const GIT_NOT_FOUND =
    "Git was not found on PATH. Install Git (or add its folder to PATH), then try again."

/** An error shaped like execFile's own spawn failure, so ENOENT checks keep working. */
function notFoundError(): ExecFileException {
    return Object.assign(new Error(GIT_NOT_FOUND), { code: "ENOENT" }) as ExecFileException
}

/**
 * execFile for git. Same callback contract as execFile (string stdout/stderr);
 * when git is missing the callback gets an ENOENT error asynchronously, as a
 * real spawn failure would, and nothing is spawned.
 */
export function execGit(
    args: readonly string[],
    opts: ExecFileOptions,
    cb: (err: ExecFileException | null, stdout: string, stderr: string) => void
): void {
    const bin = gitBin()
    if (!bin) {
        process.nextTick(() => cb(notFoundError(), "", GIT_NOT_FOUND))
        return
    }
    execFile(bin, args, opts, (err, stdout, stderr) => cb(err, String(stdout ?? ""), String(stderr ?? "")))
}

/** spawn for git (stdin / streaming callers). Throws GIT_NOT_FOUND rather than spawn a bare name. */
export function spawnGit(
    args: readonly string[],
    opts: SpawnOptionsWithoutStdio = {}
): ChildProcessWithoutNullStreams {
    const bin = gitBin()
    if (!bin) throw notFoundError()
    return spawn(bin, args, { ...opts, shell: false })
}
