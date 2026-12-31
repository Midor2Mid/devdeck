/**
 * Where the Browser's feedback for an agent is written: a file inside the
 * project, `.devdeck/feedback/feedback-<ms>.md`.
 *
 * - `.devdeck/` gets a `.gitignore` of `*` the first time, so captured page
 *   output (and anything the redaction missed) is never committed.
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
import { feedbackFileName } from "./agentSend"

export const FEEDBACK_KEEP = 20

/** The feedback files in `dir`, newest first (their names carry the time). */
function feedbackFiles(dir: string): string[] {
    return readdirSync(dir)
        .filter((n) => /^feedback-\d+\.md$/.test(n))
        .sort((a, b) => Number(b.slice(9, -3)) - Number(a.slice(9, -3)))
}

/**
 * Write `body` and return its path relative to `root` (forward slashes), or
 * null when it would not land inside `root`.
 */
export function writeFeedbackFile(root: string, body: string, now: number = Date.now()): string | null {
    const devdeck = join(root, ".devdeck")
    mkdirSync(devdeck, { recursive: true })
    const ignore = join(devdeck, ".gitignore")
    if (!existsSync(ignore)) atomicWrite(ignore, "*\n")
    const dir = join(devdeck, "feedback")
    mkdirSync(dir, { recursive: true })
    if (!isWithinRoots(dir, [root])) return null
    const name = feedbackFileName(now)
    atomicWrite(join(dir, name), body)
    for (const old of feedbackFiles(dir).slice(FEEDBACK_KEEP)) {
        try {
            unlinkSync(join(dir, old))
        } catch {
            /* best effort: a file in use stays until the next write */
        }
    }
    return `.devdeck/feedback/${name}`
}
