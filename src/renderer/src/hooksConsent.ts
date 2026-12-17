/**
 * The one question DevDeck asks before its Claude panes can report their own
 * state: may it turn on the local listener?
 *
 * The owner's ruling (2026-12-17): one consent click, never a silent switch-on.
 * The hooks themselves need no consent of their own — they live in DevDeck's
 * own file and reach Claude through a launch flag, writing nothing into the
 * user's Claude config — but they post to a listening port, and a listening port
 * is something the user opts into.
 *
 * Asked ONCE, ever. Either answer records `mcpServer.hooksAsked`; "Not now" is
 * remembered and the Settings toggle stays the way back. Shown with the existing
 * confirm dialog — no new attention surface — at the moment a Claude agent pane
 * is about to start, and the pane waits for the answer, so a "Turn it on" hooks
 * the very pane (or Board card) that prompted it rather than the next one.
 *
 * The decision is pure; the ask is single-flight, so six panes restored at once
 * produce one dialog and all six wait on the same answer.
 */
import { confirm, type ConfirmOptions } from "./confirm"
import { isClaudeCommand } from "../../shared/hookLaunch"
import { useSettings } from "./settings"

/**
 * The copy. Every clause is a checked claim: the listener binds 127.0.0.1 and
 * checks a bearer token (main/mcpserver.ts); its MCP tools are read-only
 * (main/mcptools.ts); the hooks file lives in DevDeck's own data folder and is
 * passed with `--settings` (main/claudeHooks.ts), so no Claude or project file
 * is touched.
 */
export const HOOKS_CONSENT: ConfirmOptions = {
    title: "Let Claude panes report their own state?",
    message:
        "Claude panes that DevDeck starts can tell DevDeck themselves when they are working, " +
        "waiting on you, or done, instead of DevDeck guessing from the terminal. Board cards " +
        "then move to Review when the agent says its turn has ended.\n\n" +
        "This turns on DevDeck's local listener: this computer only (127.0.0.1), protected by a " +
        "token. The same listener serves DevDeck's read-only MCP tools. Nothing is written to " +
        "your Claude settings or your project.\n\n" +
        "You can turn it off at any time in Settings → MCP.",
    confirmLabel: "Turn it on",
    cancelLabel: "Not now",
    // It can open by itself (auto-start, a pipeline step) mid-typing: Enter and
    // Space must not mean yes, so focus starts on "Not now".
    deliberate: true
}

/**
 * Should starting this pane ask? Only a Claude agent pane, listener off, never
 * asked — and only once settings have loaded: before that, `mcp` is the
 * built-in default, which says "off, never asked" for everyone. A pane that
 * mounts that early starts un-hooked and the question waits for the next one.
 */
export function shouldAskHooksConsent(a: {
    isAgent: boolean
    command: string | undefined
    mcp: { enabled: boolean; hooksAsked?: boolean }
    settingsLoaded: boolean
}): boolean {
    if (!a.settingsLoaded) return false
    if (!a.isAgent || !a.command || a.mcp.enabled || a.mcp.hooksAsked) return false
    return isClaudeCommand(a.command)
}

export interface ConsentDeps {
    confirm: (opts: ConfirmOptions) => Promise<boolean>
    /** Record that the question was asked and declined. */
    markAsked: () => void
    /** Turn the listener on and wait for it (records the ask too). */
    enable: () => Promise<boolean>
}

let inflight: Promise<void> | null = null

/**
 * Ask, once, and settle when the answer has taken effect (the listener is up,
 * or the decline is recorded). Never rejects: a pane waiting on this must spawn
 * whatever happens, so a failure here spawns it un-hooked.
 */
export function askHooksConsent(deps: ConsentDeps): Promise<void> {
    if (inflight) return inflight
    const run = async (): Promise<void> => {
        try {
            if (await deps.confirm(HOOKS_CONSENT)) await deps.enable()
            else deps.markAsked()
        } catch {
            try {
                deps.markAsked()
            } catch {
                /* nothing left to record it with */
            }
        }
    }
    // Cleared in a `.finally` rather than inside `run`, so it is cleared AFTER
    // the assignment even if `run` settles synchronously.
    const p = run().finally(() => {
        inflight = null
    })
    inflight = p
    return p
}

/** The ask, wired to the real dialog and settings. Shared by the pane and the pipeline runner. */
export function askHooksConsentNow(): Promise<void> {
    return askHooksConsent({
        confirm,
        markAsked: () => useSettings.getState().setMcpServer({ hooksAsked: true }),
        enable: () => useSettings.getState().enableMcpServerNow()
    })
}
