import { homedir } from "os"
import { join, resolve, sep } from "path"
import * as agentSessions from "./agentSessions"
import * as ptyMgr from "./pty"
import { readTail } from "./transcripts"
import { encodeProjectDir, SESSION_ID_RE } from "../shared/paths"
import { lastModelSince } from "../shared/observedModel"

/**
 * The model a pane's Claude session actually ran, or null when DevDeck cannot
 * say: no recorded conversation for the pane (the hook has not fired yet, or
 * this is not a Claude pane), no process started this run, or no assistant row
 * since that process started. Null is "not reported yet", never "unknown model".
 *
 * Inputs are what main already holds - the hook-recorded binding (session id
 * validated on record and on load) and the pty's own start time - so the
 * renderer only names a pane. The file is confined to ~/.claude/projects.
 */
export function observedModel(termId: string): string | null {
    const since = ptyMgr.spawnedAt(termId)
    if (since === undefined) return null
    const s = agentSessions.get(termId)
    if (!s || !SESSION_ID_RE.test(s.cliSessionId) || !s.cwd) return null
    const root = resolve(join(homedir(), ".claude", "projects"))
    const file = resolve(join(root, encodeProjectDir(s.cwd), s.cliSessionId + ".jsonl"))
    if (!file.startsWith(root + sep)) return null
    return lastModelSince(readTail(file), since)
}
