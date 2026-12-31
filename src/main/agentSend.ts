/**
 * Typing a prompt the renderer composed from other people's text into an
 * agent's pane - the Browser's "→ Agent", whose text carries page-authored
 * console lines, request URLs and picked element text.
 *
 * Gated here, in main, like the decision gate (`answerDecision`): the renderer
 * only knows what it last saw, and if the agent had exited, the text would be
 * typed into the bare shell left behind and each of its lines run as a
 * command. So the write happens only when the pty is live, no paste is
 * draining into it, and the agent-liveness probe (`agentAlive`) says an agent
 * is in that console now. A probe that throws counts as "not there": fail
 * closed.
 *
 * The text is also reduced to ONE line before it is typed, with exactly one
 * Enter after it. Bracketed paste would keep its line breaks, but main cannot
 * see whether the receiving program turned bracketed paste on, and where it
 * has not, every newline inside the brackets is an Enter. One line cannot
 * submit early whatever is listening.
 *
 * Dependencies are injected so the gate is tested without a pty or Electron.
 */
import { cleanLine } from "../shared/safeText"
import { sanitizePaste } from "../shared/termClipboard"

/** The most characters typed in one send - a prompt, not a document. */
export const AGENT_SEND_CAP = 12_000

export type AgentSendResult =
    | { ok: true }
    | { ok: false; reason: "invalid" | "not-running" | "pasting" | "exited" }

export interface AgentSendDeps {
    isLivePty: (termId: string) => boolean
    isPasting: (termId: string) => boolean
    agentAlive: (termId: string) => Promise<boolean>
    /** Write as typed input (main's `typeInto`, so a typed answer is still spent like one). */
    write: (termId: string, data: string) => void
}

/**
 * The bytes typed for `text`: escape sequences removed whole, its lines joined with " / " on one line, every
 * control character (ESC, CR, LF, C1, bidi) removed, capped, then one Enter.
 * "" when nothing printable is left. Pure.
 */
export function agentSendBytes(text: string): string {
    // Whole escape sequences first (sanitizePaste), so no parameter bytes of a
    // stripped ESC[201~ or a ConPTY key encoding survive as text.
    const line = sanitizePaste(String(text))
        .split(/\r\n|\r|\n/)
        .map((l) => cleanLine(l))
        .filter(Boolean)
        .join(" / ")
        .slice(0, AGENT_SEND_CAP)
    return line ? line + "\r" : ""
}

export async function sendToAgentPty(termId: unknown, text: unknown, d: AgentSendDeps): Promise<AgentSendResult> {
    if (typeof termId !== "string" || !termId || typeof text !== "string") return { ok: false, reason: "invalid" }
    const bytes = agentSendBytes(text)
    if (!bytes) return { ok: false, reason: "invalid" }
    if (!d.isLivePty(termId)) return { ok: false, reason: "not-running" }
    let alive = false
    try {
        alive = await d.agentAlive(termId)
    } catch {
        alive = false
    }
    if (!alive) return { ok: false, reason: "exited" }
    // Again after the await: the probe took real time.
    if (!d.isLivePty(termId)) return { ok: false, reason: "not-running" }
    if (d.isPasting(termId)) return { ok: false, reason: "pasting" }
    d.write(termId, bytes)
    return { ok: true }
}
