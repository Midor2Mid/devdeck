/**
 * Where the Browser's feedback for an agent is written: a file inside the
 * project, `.devdeck/feedback/feedback-<ms>.md`.
 *
 * - `.devdeck/feedback/` gets its own `.gitignore` of `*`, written on every
 *   hand-over, so captured page output (and anything the redaction missed) is
 *   never committed. The deepest ignore file wins in git, so this holds
 *   whatever a parent says - a user's `.devdeck/.gitignore` with `!*`
 *   included - with no parsing of their rules. If it cannot be written,
 *   nothing is. `.devdeck/` still gets a `.gitignore` of `*` the first time.
 * - The directory is checked to resolve inside the project root after it
 *   exists, so a junction named `.devdeck` cannot carry the file elsewhere.
 * - Only the newest `FEEDBACK_KEEP` files are kept.
 *
 * Plain fs, no Electron: tested against a temp folder.
 */
import { existsSync, mkdirSync, readdirSync, unlinkSync } from "fs"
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
    mkdirSync(dir, { recursive: true })
    // And again once it exists, for a link created in between.
    if (!isWithinRoots(dir, [root])) return { refused: "outside" }
    const ignore = join(devdeck, ".gitignore")
    if (!existsSync(ignore)) atomicWrite(ignore, "*\n")
    // Every time, and before the feedback: no ignore file, no feedback file.
    try {
        atomicWrite(join(dir, ".gitignore"), "*\n")
    } catch {
        return { refused: "not-ignored" }
    }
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
