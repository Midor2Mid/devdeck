/**
 * Where the Browser's feedback for an agent is written: a file inside the
 * project, `.devdeck/feedback/feedback-<ms>.md`.
 *
 * - `.devdeck/` gets a `.gitignore` of `*` the first time, so captured page
 *   output (and anything the redaction missed) is never committed. One that
 *   already exists (the user's, perhaps committed) is read, not rewritten: if
 *   it does not keep `feedback/` out of git, nothing is written and the user
 *   is told which line to add (`ignoresFeedback`). Refusing is simpler and
 *   safer than editing their ignore rules or `.git/info/exclude`, which a
 *   worktree does not even have as a folder.
 * - The directory is checked to resolve inside the project root after it
 *   exists, so a junction named `.devdeck` cannot carry the file elsewhere.
 * - Only the newest `FEEDBACK_KEEP` files are kept.
 *
 * Plain fs, no Electron: tested against a temp folder.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "fs"
import { join } from "path"
import { atomicWrite } from "./atomic"
import { isWithinRoots } from "./files"
import { feedbackFileName, type SavedFeedback } from "./agentSend"

export const FEEDBACK_KEEP = 20

/** The feedback files in `dir`, newest first (their names carry the time). */
function feedbackFiles(dir: string): string[] {
    return readdirSync(dir)
        .filter((n) => /^feedback-\d+\.md$/.test(n))
        .sort((a, b) => Number(b.slice(9, -3)) - Number(a.slice(9, -3)))
}

/** Lines of a .gitignore that ignore everything in `.devdeck/`, or `feedback/` itself. */
const COVERS = new Set(["*", "/*", "**", "/**", "feedback", "feedback/", "/feedback", "/feedback/", "feedback/*", "feedback/**", "/feedback/*", "/feedback/**"])

/**
 * Does `.devdeck/.gitignore` text keep `feedback/` out of git? A line that
 * covers it, and no negation that could bring any of it back ("!feedback...",
 * or one ending in "*" or ".md"). Conservative by design: a false "no" costs a
 * refused send with the fix named; a false "yes" commits captured page output.
 * Pure.
 */
export function ignoresFeedback(text: string): boolean {
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    const reopens = lines.some((l) => l.startsWith("!") && (/feedback/i.test(l) || l.endsWith("*") || /\.md$/i.test(l)))
    return !reopens && lines.some((l) => COVERS.has(l))
}

/**
 * Write `body` under `root`'s `.devdeck/feedback/`. Its absolute path, and
 * the path relative to `root` (forward slashes); or why it was not written.
 */
export function writeFeedbackFile(root: string, body: string, now: number = Date.now()): SavedFeedback {
    const devdeck = join(root, ".devdeck")
    const dir = join(devdeck, "feedback")
    // Before anything is created: an existing .devdeck (or feedback) that is
    // a junction or symlink out of the project would otherwise take the mkdir
    // and the writes with it. isWithinRoots resolves the deepest part that
    // exists, so this sees through a link that is already there.
    if (!isWithinRoots(dir, [root])) return { refused: "outside" }
    // Before anything is created, too: an ignore file that would let the
    // folder be committed refuses the write instead of filling it.
    const ignore = join(devdeck, ".gitignore")
    if (existsSync(ignore) && !ignoresFeedback(readFileSync(ignore, "utf8"))) return { refused: "not-ignored" }
    mkdirSync(dir, { recursive: true })
    // And again once it exists, for a link created in between.
    if (!isWithinRoots(dir, [root])) return { refused: "outside" }
    if (!existsSync(ignore)) atomicWrite(ignore, "*\n")
    const name = feedbackFileName(now)
    atomicWrite(join(dir, name), body)
    for (const old of feedbackFiles(dir).slice(FEEDBACK_KEEP)) {
        try {
            unlinkSync(join(dir, old))
        } catch {
            /* best effort: a file in use stays until the next write */
        }
    }
    return { abs: join(dir, name), rel: `.devdeck/feedback/${name}` }
}
