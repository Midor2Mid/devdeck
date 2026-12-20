import { homedir } from "os"
import { join, resolve, sep } from "path"
import * as agentSessions from "./agentSessions"
import * as ptyMgr from "./pty"
import { readTail } from "./transcripts"
import { encodeProjectDir, SESSION_ID_RE } from "../shared/paths"
import { lastModelSince } from "../shared/observedModel"
import type { ObservedModel } from "../shared/observedModel"

/**
 * The model a pane's Claude session actually ran, read from its transcript.
 *
 * Which transcript is the hard part, and nothing here guesses it. Two facts
 * name one, in order:
 *  1. the hook-recorded binding (agentSessions) - exact, but only exists when
 *     agent signals (the local listener) are on, which is off by default;
 *  2. `resumedId`: the conversation the renderer itself launched this pane
 *     into with `--resume <id>` this run (store.resumedThisRun). A launch
 *     argument DevDeck wrote, not an inference about the folder. Its cwd is
 *     the live pty's own, never a renderer string.
 * With neither, the answer is `unbound`, and `signalsOff` says whether turning
 * signals on would change that - so the UI can say why instead of "yet".
 *
 * Rows older than the pane's current process are ignored (`pty.spawnedAt`):
 * a pane's binding outlives its process, the previous run's model does not.
 * The file is confined to ~/.claude/projects.
 */
export function observedModel(termId: string, resumedId: string | undefined, signalsOn: boolean): ObservedModel {
    const since = ptyMgr.spawnedAt(termId)
    if (since === undefined) return { model: null, spawnedAt: null }
    let sid: string | undefined
    let cwd: string | undefined
    const bound = agentSessions.get(termId)
    if (bound && SESSION_ID_RE.test(bound.cliSessionId) && bound.cwd) {
        sid = bound.cliSessionId
        cwd = bound.cwd
    } else if (typeof resumedId === "string" && SESSION_ID_RE.test(resumedId)) {
        sid = resumedId
        cwd = ptyMgr.liveSessions().find((s) => s.id === termId)?.cwd
    }
    if (!sid || !cwd) return { model: null, spawnedAt: since, unbound: signalsOn ? "pending" : "signals-off" }
    const root = resolve(join(homedir(), ".claude", "projects"))
    const file = resolve(join(root, encodeProjectDir(cwd), sid + ".jsonl"))
    if (!file.startsWith(root + sep)) return { model: null, spawnedAt: since }
    return { model: lastModelSince(readTail(file), since), spawnedAt: since }
}
