import { useEffect, useRef, useState } from "react"
import { forgetObservedModel } from "../observedModels"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import { SearchAddon } from "@xterm/addon-search"
import { paneRegistry } from "../paneRegistry"
import { useSettings, startingLabel, resumeByIdCommand, settingsLoaded } from "../settings"
import { planResume, heldByOther, type ResumePlan, type ClaimedConversation } from "../resumePlan"
import { SHELL, useStore } from "../store"
import { THEMES } from "../themes"
import { exitNotice, exitCodeOf, neverStartedOf, deadBarCopy } from "../termExit"
import { isTerminalAutoReply } from "../termReplies"
import { toast } from "../toast"
import { ptyCreateOpts } from "../paneSpawn"
import { askHooksConsentNow, shouldAskHooksConsent } from "../hooksConsent"
import type { ExchangePreview } from "../../../preload/index"

const IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)

/**
 * How long a spawning pane says nothing at all.
 *
 * A pane that mounts onto a session that is already running asks main to
 * create it too, and gets the whole kept buffer replayed over `pty:data`
 * within a few milliseconds. Without this delay every tab and project switch
 * would flash "Starting PowerShell…" across output that was already there.
 */
const START_SETTLE_MS = 250
/**
 * When "Starting" becomes "Still starting". Measured silence before the first
 * byte is ~4s for a shell and ~12s for an agent, so five seconds is past the
 * normal case for one and mid-way through the other - which is the point: it
 * distinguishes slow from stuck without claiming to know which.
 */
const START_SLOW_MS = 5000

/**
 * The exit notice, ANSI-dimmed the same way on both call sites: the live
 * `pty:exit` handler below, and the corpse replay for a pane that mounted
 * onto an already-dead session. One string, one place it can drift.
 */
function writeExitNotice(term: Terminal, exitCode: number): void {
    term.write("\r\n\x1b[90m" + exitNotice(exitCode, IS_WINDOWS) + "\x1b[0m\r\n")
}

/** "4m ago" / "3h ago" / "2d ago" - enough to tell two conversations apart. */
function ago(ms: number): string {
    if (!ms) return "time unknown"
    const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000))
    if (mins < 1) return "just now"
    if (mins < 60) return `${mins}m ago`
    const hours = Math.round(mins / 60)
    if (hours < 48) return `${hours}h ago`
    return `${Math.round(hours / 24)}d ago`
}

/**
 * One conversation, labelled so it can be told apart from another (spec A3):
 * Claude's own title when the transcript has one, else the last prompt; then
 * when, how much, and which branch. A conversation something outside DevDeck
 * is writing carries the qualified-value marker - `~` and a dashed rule in
 * --muted - because "in use elsewhere" is an inference (spec A2).
 */
function CandidateLabel({ preview, busy }: { preview?: ExchangePreview; busy: boolean }): JSX.Element {
    const label = preview?.title || preview?.lastPrompt || "(no prompt in the last part of this transcript)"
    const count = preview?.messageCount ?? 0
    const meta = [
        preview ? ago(preview.when) : "time unknown",
        count === 1 ? "1 message" : count > 1 ? `${count}+ messages` : ""
    ]
        .filter(Boolean)
        .join(" · ")
    const branch = preview?.branch
    return (
        <>
            <span className="resume-candidate-prompt">{label}</span>
            <span className="resume-candidate-when">
                {meta}
                {branch && (
                    <>
                        {" · "}
                        <span className="resume-candidate-branch">{branch}</span>
                    </>
                )}
            </span>
            {busy && (
                <span className="resume-candidate-busy">
                    <span aria-hidden="true">~</span> written to since DevDeck started — may be open in another
                    terminal
                </span>
            )}
        </>
    )
}

/**
 * A conversation already open in another DevDeck pane (spec A1). Its only
 * action is to go there: spawning it here would open one conversation twice,
 * which is the bug this whole feature removes.
 */
function ClaimedRow({ claim, preview }: { claim: ClaimedConversation; preview?: ExchangePreview }): JSX.Element {
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    return (
        <button className="resume-candidate resume-candidate-claimed" onClick={() => jumpToTerm(claim.termId)}>
            <span className="resume-candidate-prompt">
                {preview?.title || preview?.lastPrompt || "A conversation"}
            </span>
            <span className="resume-candidate-when">
                Open in another pane · Go to it <span aria-hidden="true">→</span>
            </span>
        </button>
    )
}

interface Props {
    termId: string
    /** Command auto-run once the shell is ready (e.g. "claude"); undefined = plain shell. */
    initialCommand?: string
    cwd: string
    focused: boolean
    onFocus: (termId: string) => void
}

/**
 * One xterm.js instance bound to one pty (by termId). On mount it attaches to
 * the pty (the main process spawns it, or replays its buffer if it already
 * exists). On unmount it detaches but does NOT kill the pty - the session lives
 * on so it survives split/tab/project switches. Killing is explicit (close).
 */
export function TerminalPane({ termId, initialCommand, cwd, focused, onFocus }: Props): JSX.Element {
    const paneRef = useRef<HTMLDivElement>(null)
    const deadBarRef = useRef<HTMLDivElement>(null)
    const containerRef = useRef<HTMLDivElement>(null)
    const termRef = useRef<Terminal | null>(null)
    const fitRef = useRef<FitAddon | null>(null)
    // Holds the pty-spawn closure so the resume prompt can launch it after mount.
    const spawnRef = useRef<((cmd?: string) => void) | null>(null)
    const fontFamily = useSettings((s) => s.terminal.fontFamily)
    const fontSize = useSettings((s) => s.terminal.fontSize)
    const themeId = useSettings((s) => s.appearance.theme)
    // A held pane waits for the user before it launches: a restored session for
    // a resume/fresh choice, a dead one for a restart.
    const hold = useStore((s) => s.paneHold[termId])
    const openSettings = useSettings((s) => s.openSettings)
    // Read at render: `hold` flips to "restart" after the exit is recorded, so
    // the module maps are current whenever the bar is drawn.
    const deadCopy = deadBarCopy({
        exitCode: exitCodeOf(termId),
        neverStarted: neverStartedOf(termId),
        isWindows: IS_WINDOWS
    })
    const releaseHold = useStore((s) => s.releaseHold)
    // The stable slice (the store's own object), never a derived array/object in
    // the selector - a fresh value per call spins the render loop forever. The
    // card derives "which candidate is held by another pane" from it below.
    const resumedThisRun = useStore((s) => s.resumedThisRun)
    // The replay effect below is only correct for a pane that MOUNTED onto an
    // already-dead session (reached via another tab/project after the process
    // died). If this pane instance was mounted and watching when the process
    // exited, its terminal already holds every byte main kept - the live
    // `pty:exit` handler in the attach effect wrote the notice already - so
    // replaying would print the whole session twice, with two exit notices,
    // under a bar that claims the output is above. Captured once, at the
    // value `hold` already has at mount, not re-derived on every render.
    const bornDead = useRef(useStore.getState().paneHold[termId] === "restart")

    // ---- "Starting …" ------------------------------------------------------
    // Between the click and the first byte this pane was an unlabelled black
    // rectangle for a measured 4s (shell) / 12s (agent) - indistinguishable
    // from a spawn that hung. The three states now render differently: nothing
    // yet (bare pane, under START_SETTLE_MS), starting (this line), and dead
    // (the exit notice in the buffer, plus .dead-bar).
    const [startNotice, setStartNotice] = useState<"" | "starting" | "slow">("")
    const [startName, setStartName] = useState("")
    // What the launch decision came to, once it has been made. `null` while the
    // IPC round-trip is in flight - the pane shows its held card in the meantime,
    // which is what it showed before this feature existed.
    const [plan, setPlan] = useState<ResumePlan | null>(null)
    // Previews for the candidates a "hold" offers, keyed by session id.
    const [previews, setPreviews] = useState<Record<string, ExchangePreview>>({})
    // Transcripts something outside DevDeck has written since launch (spec A2).
    // Only consulted for rows on the card; the decision already used it.
    const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
    // A sole-claimant (inferred) resume was spawned. The label stays until the
    // user types into this pane (cleared from the xterm input handler, NOT from
    // output: the first byte is the shell prompt, before the agent has started).
    // The ref keeps the keystroke hot path free of a setState per key.
    const [inferred, setInferred] = useState(false)
    const inferredRef = useRef(false)
    // The conversation this pane last had is no longer on disk (Ruling 9).
    const [lastGone, setLastGone] = useState(false)
    // False once the attach effect has cleaned up: an async decision that comes
    // back after unmount must not spawn against a disposed terminal.
    const alive = useRef(true)
    // The busy candidate awaiting "Continue anyway". One at a time; inline in
    // its own row rather than a modal, so the alternatives stay visible.
    const [confirming, setConfirming] = useState<string | null>(null)
    const startTimers = useRef<ReturnType<typeof setTimeout>[]>([])
    // Starts settled: until `spawn` arms it, nothing is waiting to be told
    // about - which is exactly a pane that mounted onto a dead session and is
    // about to have a corpse replayed into it.
    const startSettled = useRef(true)
    const clearStartTimers = (): void => {
        for (const t of startTimers.current) clearTimeout(t)
        startTimers.current = []
    }
    /**
     * Called once a process has actually been requested for this pane - from
     * inside `spawn`, so a refused spawn (a blank custom-shell path) never
     * claims to be starting anything.
     *
     * Not sticky: a pane whose process died and was restarted from the dead bar
     * spawns again through the same closure and is entitled to say so, so this
     * re-arms `startSettled`.
     */
    const beginStarting = (name: string): void => {
        clearStartTimers()
        startSettled.current = false
        setStartName(name)
        setStartNotice("")
        startTimers.current = [
            setTimeout(() => setStartNotice("starting"), START_SETTLE_MS),
            setTimeout(() => setStartNotice("slow"), START_SLOW_MS)
        ]
    }
    /**
     * The pane has heard from the process - any byte, including the single
     * notice `pty.ts` writes for a spawn that failed before it started, and
     * including a dead session's replayed buffer. Guarded by a ref because the
     * caller is the `pty:data` hot path: a setState per chunk would re-render
     * React on every line of terminal output.
     */
    const settleStarting = (): void => {
        if (startSettled.current) return
        startSettled.current = true
        clearStartTimers()
        setStartNotice("")
    }

    const resumeAgentId = useStore.getState().agentOf(termId)
    const isAgentPane = resumeAgentId !== SHELL
    const resumePreset = useSettings.getState().agentById(resumeAgentId)
    // Never resolve to an empty command (which would open a bare shell for a
    // restored agent whose preset was deleted): fall back to the launch command,
    // then to the agent id itself as a best guess.
    const coldCmd = resumePreset?.command || initialCommand || resumeAgentId
    const resumeCmd = resumePreset?.resumeArgs
        ? `${resumePreset.command} ${resumePreset.resumeArgs}`
        : coldCmd
    // Resume and Start fresh are only two different buttons when the preset has
    // a resumeArgs to make Resume mean something else - several shipped presets
    // (claude-yolo, gemini) and any user preset without one leave resumeCmd
    // falling back to coldCmd, so both buttons would run the identical command.
    // TerminalView.tsx's own resume affordance already gates on `a.resumeArgs`
    // for the same reason.
    const canResumeAgent = isAgentPane && !!resumePreset?.resumeArgs
    const resolveHold = (mode: "resume" | "fresh" | "restart"): void => {
        // Only mark the pane released if it actually started. The spawn closure
        // is set inside the attach effect's async tail, so a click landing in
        // that gap used to clear the flag without ever launching a pty, leaving
        // a dead pane with no way back; now the buttons stay up.
        const spawn = spawnRef.current
        if (!spawn) return
        spawn(mode === "resume" ? resumeCmd : mode === "fresh" ? coldCmd : initialCommand)
        releaseHold(termId)
        termRef.current?.focus()
    }

    /**
     * The user answered the question DevDeck could not: this pane is that
     * conversation. Launch it by id - no inference marker, because this is not
     * an inference.
     */
    const resolveCandidate = (sessionId: string): void => {
        // Continuing asks first (spec A2): a conversation something else is
        // writing gets one explicit confirmation before it is opened here too.
        if (busy.has(sessionId)) {
            setConfirming(sessionId)
            return
        }
        launchCandidate(sessionId)
    }

    const launchCandidate = (sessionId: string): void => {
        setConfirming(null)
        const spawn = spawnRef.current
        if (!spawn) return
        // Re-checked at click time: the row may have been rendered before another
        // pane picked this conversation. Opening it here would open it twice.
        if (heldByOther(useStore.getState().resumedThisRun, termId, sessionId)) return
        const preset = useSettings.getState().agentById(useStore.getState().agentOf(termId))
        const cmd = preset ? resumeByIdCommand(preset, sessionId) : undefined
        if (!cmd) return
        useStore.getState().noteResumed(termId, sessionId)
        spawn(cmd)
        releaseHold(termId)
        termRef.current?.focus()
    }

    /**
     * Decide what a restored agent pane launches into, and launch it.
     *
     * Runs inside the attach effect's async tail, where `spawn` is known to
     * exist. Everything it needs comes over IPC, so it is async and the pane
     * keeps its card until it answers - a slow disk must not produce a pane that
     * is blank and doing nothing.
     */
    const autoResume = async (spawn: (cmd?: string) => void): Promise<void> => {
        const st = useStore.getState()
        const agentId0 = st.agentOf(termId)
        // Same rule as everywhere else a session's directory is resolved, so an
        // empty termCwd cannot read as "no conversations here".
        const paneCwd = st.sessionCwd(termId)
        const preset = useSettings.getState().agentById(agentId0)
        const canResumeById = !!preset?.resumeIdArgs?.includes("{id}")
        // After every await: the user may have clicked Start fresh, the pane may
        // have unmounted, or its agent may have changed. Any of those means this
        // decision is about a pane that is no longer waiting for it.
        const stale = (): boolean =>
            !alive.current ||
            useStore.getState().paneHold[termId] !== "resume" ||
            useStore.getState().agentOf(termId) !== agentId0

        let bindings: Awaited<ReturnType<typeof window.api.agentSessions.all>>
        let listed: Awaited<ReturnType<typeof window.api.transcripts.list>>
        try {
            ;[bindings, listed] = await Promise.all([
                window.api.agentSessions.all(),
                canResumeById ? window.api.transcripts.list(paneCwd) : Promise.resolve([])
            ])
        } catch (err) {
            // Safe degrade: `plan` stays null and the old card stays up.
            console.warn("auto-resume: could not read sessions", err)
            return
        }
        if (stale()) return
        // `null` = the folder could not be read (e.g. EPERM from an AV scan at
        // startup), which is not "no conversations". Forgetting a binding on that
        // evidence would lose it for good, so change nothing: the old card stays.
        if (listed === null) {
            console.warn("auto-resume: could not list transcripts for", paneCwd)
            return
        }
        const transcriptList = listed

        // A recorded conversation only counts if its transcript is still on disk.
        // Without that a deleted conversation would keep claiming its id (and
        // resume would be handed an id the CLI refuses).
        const onDisk = new Set(transcriptList.map((t) => t.sessionId))
        const live = (id: string | undefined): string | undefined =>
            !canResumeById || (id && onDisk.has(id)) ? id : undefined

        // Every AGENT pane whose directory is this one. A shell pane sharing the
        // repo is not a claimant for "which agent owns this conversation" -
        // counting it would make an otherwise unambiguous case ambiguous, which
        // is the same refusal `attribute()` gets wrong-way-round if it counts
        // shells.
        // Read AFTER the awaits: other panes have been deciding in the meantime, and
        // the snapshot taken before them does not know what they just resumed.
        const now = useStore.getState()
        const panesInCwd = now.agentPanesInCwd(paneCwd).map((p) => {
            const entry = bindings[p.termId]
            // An entry recorded against a different directory or a different
            // agent is not about this pane any more.
            const usable = entry && entry.cwd === p.cwd && entry.agentId === p.agentId
            const persisted = usable ? live(entry.cliSessionId) : undefined
            if (usable && !persisted && p.termId === termId) {
                // THIS pane's recorded conversation is gone. Forget the binding
                // and plan the pane as unbound, so it falls to rule 2 or 3.
                window.api.agentSessions.forget(termId)
                setLastGone(true)
            }
            // Failing a persisted entry, a conversation this pane resumed earlier
            // in THIS run still claims it - otherwise a pane that resumed by pick
            // or inference (no hooks, so no entry) would look "unclaimed", and
            // with A2 its own fresh writes would read as another terminal's.
            return {
                termId: p.termId,
                boundSessionId: persisted ?? live(now.resumedThisRun[p.termId])
            }
        })

        const decided = planResume({ termId, canResumeById, panesInCwd, transcripts: transcriptList })
        setPlan(decided)
        setBusy(new Set(transcriptList.filter((t) => t.writtenSinceLaunch).map((t) => t.sessionId)))

        if (decided.kind === "hold") {
            // Previews, for the list the card is about to show. Best-effort and
            // parallel: a candidate we cannot read is simply listed without one.
            // Claimed rows are previewed too: "Open in another pane" needs a title
            // to say WHICH conversation is over there (spec A1).
            const ids = [...decided.candidates.slice(0, 5), ...decided.claimed.map((c) => c.sessionId)]
            try {
                const got = await Promise.all(ids.map((id) => window.api.transcripts.preview(paneCwd, id)))
                if (stale()) return
                const byId: Record<string, ExchangePreview> = {}
                for (const p of got) if (p) byId[p.sessionId] = p
                setPreviews(byId)
            } catch (err) {
                console.warn("auto-resume: could not read previews", err)
            }
            return
        }

        const cmd = preset ? resumeByIdCommand(preset, decided.sessionId) : undefined
        if (!cmd) {
            // The plan said resume and the preset cannot build the command. Do not
            // improvise a launch: fall back to asking.
            setPlan({ kind: "hold", reason: "no-support", candidates: [], claimed: [] })
            return
        }
        useStore.getState().noteResumed(termId, decided.sessionId)
        spawn(cmd)
        if (decided.kind === "sole-claimant") {
            inferredRef.current = true
            setInferred(true)
        }
        releaseHold(termId)
    }

    useEffect(() => {
        const container = containerRef.current
        if (!container) return
        alive.current = true

        const term = new Terminal({
            fontFamily: useSettings.getState().terminal.fontFamily,
            fontSize: useSettings.getState().terminal.fontSize,
            cursorBlink: true,
            allowProposedApi: true,
            lineHeight: THEMES[useSettings.getState().appearance.theme].termLineHeight,
            theme: THEMES[useSettings.getState().appearance.theme].xterm
        })
        const fit = new FitAddon()
        const search = new SearchAddon()
        term.loadAddon(fit)
        term.loadAddon(search)
        term.open(container)
        termRef.current = term
        fitRef.current = fit
        paneRegistry.set(termId, { term, search })

        // Copy/paste. Ctrl+Shift+C copies the selection; Ctrl+Shift+V (and
        // right-click) paste the clipboard into the shell. Ctrl+C is left as-is
        // (SIGINT), and plain Ctrl+V still hits xterm's native paste. Clipboard
        // goes through Electron's module (the renderer's deny-all permission
        // handler blocks the async Clipboard API).
        // `term.paste()`, not a raw `pty.input()`: xterm wraps the payload in
        // DECSET 2004 brackets when the shell has asked for bracketed paste, so a
        // newline in the clipboard lands on the prompt instead of executing. The
        // raw write bypassed the capability the terminal already had — and it was
        // reached from the documented Ctrl+Shift+V chord, not just right-click.
        // A shell that never enabled 2004 receives exactly the same bytes as before.
        const pasteFromClipboard = (): void => {
            window.api.clipboard.readText().then((t) => {
                if (t) term.paste(t)
            })
        }
        // App-reserved chords must not reach the pty. App.tsx preventDefaults them
        // at window capture, but that doesn't stop xterm from *encoding* them —
        // plain Ctrl+K writes \x0b, so opening the switcher left a stray ^K on the
        // command line. Returning false means "xterm ignores this key"; the DOM
        // event still propagates, so the app handler (and find-in-terminal) run.
        // Keep in sync with the shortcut block in App.tsx.
        const isAppChord = (e: KeyboardEvent): boolean => {
            if (e.code === "Tab") return true // Ctrl+Tab / Ctrl+Shift+Tab — cycle sessions
            if (e.shiftKey) {
                // Ctrl+Shift+ P palette · F search/find · R review · J jump · K prev project
                return ["KeyP", "KeyF", "KeyR", "KeyJ", "KeyK"].includes(e.code)
            }
            if (e.code === "KeyK") return true // Ctrl+K — project switcher
            return /^Digit[1-9]$/.test(e.code) // Ctrl+1..9 — switch view
        }
        term.attachCustomKeyEventHandler((e) => {
            if (e.type !== "keydown") return true
            const mod = e.ctrlKey || e.metaKey
            // Alt+digit (jump to session) and Alt+arrow (move between panes) are
            // the app's. Without this xterm still ENCODES them, so Alt+Left would
            // write \x1b[1;3D into the shell on its way to moving focus. Narrow on
            // purpose: AltGr arrives as Ctrl+Alt on Windows layouts, so anything
            // carrying Ctrl is left alone, as is every other Alt combination.
            if (e.altKey && !mod) {
                if (/^Digit[1-9]$/.test(e.code)) return false
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.code)) return false
                return true
            }
            if (!mod || e.altKey) return true
            if (e.shiftKey) {
                const k = e.key.toLowerCase()
                if (k === "c") {
                    const sel = term.getSelection()
                    if (sel) {
                        // Clearing the selection IS this copy's success signal -
                        // the highlight vanishing is how the user learns it
                        // worked. Do it only once the write is confirmed, or a
                        // refused clipboard takes the selection away too and
                        // leaves nothing to copy by hand.
                        void window.api.clipboard.writeText(sel).then((ok) => {
                            if (!ok) {
                                toast("Couldn't reach the clipboard - your selection is still there")
                                return
                            }
                            // The pane can be closed while the write is in
                            // flight; xterm throws on a disposed terminal.
                            try {
                                term.clearSelection()
                            } catch {
                                /* pane went away mid-copy */
                            }
                        })
                    }
                    return false
                }
                if (k === "v") {
                    pasteFromClipboard()
                    return false
                }
            }
            return !isAppChord(e)
        })
        const onContextMenu = (e: MouseEvent): void => {
            e.preventDefault()
            const sel = term.getSelection()
            // Right-click copies a selection if there is one, else pastes. A
            // silent copy has no success signal to withhold, so the only honest
            // thing to add is the failure: without it the user walks away
            // believing they hold text they do not.
            if (sel)
                void window.api.clipboard.writeText(sel).then((ok) => {
                    if (!ok) toast("Couldn't reach the clipboard - nothing was copied")
                })
            else pasteFromClipboard()
        }
        container.addEventListener("contextmenu", onContextMenu)

        const safeFit = (): void => {
            if (!container.clientWidth || !container.clientHeight) return
            try {
                fit.fit()
                window.api.pty.resize(termId, term.cols, term.rows)
            } catch {
                /* resize can race with exit */
            }
        }

        // Register stream listeners BEFORE attaching so replayed buffer isn't missed.
        const offData = window.api.pty.onData(({ id, data }) => {
            if (id !== termId) return
            // Before the write, so the line is gone in the same frame the first
            // output lands. `pty.ts` reports a spawn that never started as one
            // data event carrying a notice followed by an exit, so this clears
            // on a corpse exactly as it does on a healthy shell's prompt.
            settleStarting()
            term.write(data)
        })
        const offExit = window.api.pty.onExit(({ id, exitCode }) => {
            if (id !== termId) return
            settleStarting()
            writeExitNotice(term, exitCode)
        })
        const inputSub = term.onData((data) => {
            // Answering a question by typing the answer is answering it, and
            // this is the only path a keystroke takes to a pty - so it is the
            // only place the store can learn about the commonest act there is.
            // A Set write, no render: see `actedOn` in store.ts.
            useStore.getState().notePaneInput(termId)
            // xterm also answers the terminal's own queries through onData; those
            // are not the user typing, so they must not clear the inferred label.
            // Forwarding to the pty below is unchanged.
            if (inferredRef.current && !isTerminalAutoReply(data)) {
                inferredRef.current = false
                setInferred(false)
            }
            window.api.pty.input(termId, data)
        })

        // Spawn on the first frame - or, failing that, on a timer. A minimized
        // or hidden window runs no animation frames at all, so a session
        // started from a phone while the desktop window was minimized sat
        // unspawned (blank on the phone, input dropped) until someone restored
        // the window. Timers still run in the background, merely slowed.
        let started = false
        const start = (): void => {
            if (started) return
            started = true
            clearTimeout(startFallback)
            if (container.clientWidth && container.clientHeight) {
                try {
                    fit.fit()
                } catch {
                    /* noop */
                }
            }
            // Spawn (first time) or re-attach + replay (already running).
            // A per-terminal cwd override (e.g. a git worktree) wins over the project dir.
            // For agent terminals, inject the configured model (env) + API key (main
            // decrypts it from agentId + keyEnv); plain shells get neither.
            const spawn = (cmd?: string): void => {
                const agentId = useStore.getState().agentOf(termId)
                const preset = useSettings.getState().agentById(agentId)
                // `null` means the shell setting cannot be honoured — today only a
                // `custom` selection with a blank path. Refuse the spawn and say
                // so in the pane. Passing it through would land on pty.ts's
                // `opts.shell?.file ? … : defaultShell()` and quietly start
                // PowerShell instead, which is how this went unnoticed.
                const shellKind =
                    useStore.getState().termShells[termId] ??
                    useSettings.getState().terminal.shell
                const opts = ptyCreateOpts({
                    termId,
                    cmd,
                    cwd: useStore.getState().termCwd[termId] ?? cwd,
                    cols: term.cols,
                    rows: term.rows,
                    projectId: useStore.getState().projectIdOfTerm(termId),
                    agentId,
                    preset,
                    model: useStore.getState().termModels[termId],
                    mcp: useSettings.getState().mcpServer,
                    shell: useSettings.getState().resolveShell(shellKind)
                })
                if (!opts) {
                    term.write(
                        "\r\nNo shell to start: \"Custom\" is selected in Settings → Terminal " +
                            "with no path set.\r\nSet a path, or pick another shell.\r\n"
                    )
                    return
                }
                // A real spawn is being attempted for this id, so drop any
                // never-started mark from a previous failure - otherwise a pane
                // that failed once would stay unpersistable even after a
                // successful restart.
                useStore.getState().noteSpawnAttempt(termId)
                // A new process: the model read for the last one is not this
                // one's, and its throttle must not swallow this run's first ask.
                forgetObservedModel(termId)
                window.api.pty.create(opts)
                // Only after a process has really been asked for. The closure
                // captured here is the first render's, which is safe: it
                // touches setState functions and refs, all stable for the
                // pane's lifetime.
                beginStarting(startingLabel(agentId === SHELL ? "" : agentId, preset, shellKind))
            }
            spawnRef.current = spawn
            // A held pane holds for BOTH reasons. Spawning over a corpse is what
            // destroyed the record of why the process died.
            const heldFor = useStore.getState().paneHold[termId]
            // The one hooks-consent question (hooksConsent.ts), asked before the
            // first Claude agent pane starts with the listener off. The pane
            // waits for the answer so "Turn it on" hooks THIS pane - the flag is
            // added in main only while the listener is up. Not on a held pane:
            // nothing spawns there now, so there is nothing to ask about yet.
            const consentNeeded =
                !heldFor &&
                shouldAskHooksConsent({
                    isAgent: isAgentPane,
                    command:
                        useStore.getState().termInit[termId] ??
                        initialCommand ??
                        resumePreset?.command,
                    mcp: useSettings.getState().mcpServer,
                    settingsLoaded: settingsLoaded()
                })
            if (consentNeeded) {
                void askHooksConsentNow().then(() => {
                    if (alive.current) spawn(useStore.getState().takeLaunchCommand(termId) ?? initialCommand)
                })
            } else if (!heldFor) {
                // A fresh pane whose first prompt travels as the agent's launch
                // argument starts with that line once; every later spawn (restart,
                // remount) uses the stored command, so the task is never replayed.
                spawn(useStore.getState().takeLaunchCommand(termId) ?? initialCommand)
            } else if (
                heldFor === "resume" &&
                isAgentPane &&
                useSettings.getState().terminal.autoResumeAgents
            ) {
                // A restored agent pane: work out which conversation is its own
                // and go there. Only "resume" - a "restart" hold is a corpse, and
                // relaunching over one is the bug the hold exists to prevent.
                void autoResume(spawn)
            }
        }
        const startFallback = setTimeout(start, 250)
        requestAnimationFrame(start)

        const ro = new ResizeObserver(() => safeFit())
        ro.observe(container)

        return () => {
            alive.current = false
            offData()
            offExit()
            inputSub.dispose()
            clearStartTimers()
            clearTimeout(startFallback)
            ro.disconnect()
            container.removeEventListener("contextmenu", onContextMenu)
            paneRegistry.delete(termId)
            term.dispose()
            // NOTE: intentionally NOT killing the pty - session persists.
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Re-fit only when the pane actually has dimensions (avoid 0-size fit errors).
    const refit = (): void => {
        const c = containerRef.current
        const term = termRef.current
        if (!c || !term || !c.clientWidth || !c.clientHeight) return
        try {
            fitRef.current?.fit()
            window.api.pty.resize(termId, term.cols, term.rows)
        } catch {
            /* resize can race with exit */
        }
    }

    // Live-apply font changes from settings.
    useEffect(() => {
        const term = termRef.current
        if (!term) return
        term.options.fontFamily = fontFamily
        term.options.fontSize = fontSize
        refit()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fontFamily, fontSize, termId])

    // Reserve the dead bar's height out of the terminal's usable rows BEFORE
    // fit() runs. FitAddon sizes rows to `.term-mount`'s box, so the row count
    // has to shrink at the same moment the `with-dead-bar` class lands on it -
    // otherwise xterm keeps sizing to the full pane and the bar just gets
    // layered on top of rows it already decided to use. Ordered before the
    // replay effect below so the rows are settled when the buffer is written.
    useEffect(() => {
        refit()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hold])

    // A wrapped, two-line bar (narrow split, both agent buttons) is taller
    // than the 48px default declared on `.term-pane`, and a fixed constant
    // can't follow a height that depends on the pane's width - so measure the
    // bar and feed its real height into `--dead-bar-h`, then refit.
    //
    // No feedback loop, but only because `.dead-bar`'s own min-height in
    // styles.css is a plain 48px constant, NOT this same property: this write
    // only reaches `.term-mount.with-dead-bar`'s bottom inset, a sibling box
    // this observer isn't watching. Reserving that space changes `.term-mount`'s
    // HEIGHT, not its WIDTH, and the bar's wrap (and therefore its own height)
    // is driven only by width, so even a width-only observer would be safe -
    // but the write used to also set `.dead-bar`'s own min-height, which
    // WOULD have changed the input this observer watches: once wrapped, the
    // property pinned the box at that height, the box could never report a
    // smaller size again, and the reserved space could grow but never shrink.
    useEffect(() => {
        if (hold !== "restart") return
        const bar = deadBarRef.current
        const pane = paneRef.current
        if (!bar || !pane) return
        const ro = new ResizeObserver(() => {
            pane.style.setProperty("--dead-bar-h", `${bar.offsetHeight}px`)
            refit()
        })
        ro.observe(bar)
        return () => {
            ro.disconnect()
            pane.style.removeProperty("--dead-bar-h")
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hold])

    // Show what the dead process printed, then say that it is dead.
    //
    // Fetched, not pushed: main replays a buffer through `pty:data` on create,
    // but a held pane never calls create, and that stream's handler clears the
    // exit record on any output - a pushed replay would erase the state the tile
    // is displaying. The notice is written AFTER the buffer because it is
    // rendered here, not by the process, so it is not part of what main kept.
    //
    // Gated on `bornDead`, not just `hold`: a pane that was mounted and watching
    // when the process died already has every byte in its terminal (the live
    // `pty:exit` handler above wrote the notice) - fetching and replaying the
    // same corpse here would print the whole session, and the notice, twice.
    useEffect(() => {
        if (hold !== "restart" || !bornDead.current) return
        let on = true
        void window.api.pty
            .buffer(termId)
            .then(({ buffer, exitCode }) => {
                const term = termRef.current
                if (!on || !term) return
                if (buffer) term.write(buffer)
                if (exitCode !== undefined) writeExitNotice(term, exitCode)
            })
            .catch(() => undefined) // unknown termId or a main-process throw - nothing to show
        return () => {
            on = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hold, termId])

    // Re-theme the terminal when the app theme changes.
    useEffect(() => {
        const term = termRef.current
        if (!term) return
        term.options.theme = THEMES[themeId].xterm
        term.options.lineHeight = THEMES[themeId].termLineHeight
        refit()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [themeId, termId])

    // Focus the xterm when this pane becomes the active one - but not while
    // held: xterm's `attachCustomKeyEventHandler` returns true for a plain Tab,
    // so a focused terminal swallows it into a corpse that discards it, and the
    // dead bar's Resume/Fresh/Restart buttons become mouse-only. Leaving focus
    // off the terminal lets Tab reach the bar instead.
    useEffect(() => {
        if (focused && !hold) termRef.current?.focus()
    }, [focused, hold])

    return (
        <div
            ref={paneRef}
            className={"term-pane" + (focused ? " focused" : "")}
            // The handle directional navigation reads: only mounted panes carry
            // it, so the geometry it measures is what is actually on screen.
            data-term-id={termId}
            onMouseDown={() => onFocus(termId)}
        >
            <div
                ref={containerRef}
                className={"term-mount" + (hold === "restart" ? " with-dead-bar" : "")}
            />
            {/* No spinner: a static line carries this on its own, reads
                identically under prefers-reduced-motion, and cannot imply
                progress nothing here is measuring. `!hold` so a held pane's
                card or dead bar is never competing with it. */}
            {!hold && startNotice && (
                <div className="term-starting" role="status">
                    {startNotice === "slow" ? "Still starting" : "Starting"} {startName}…
                </div>
            )}
            {!hold && inferred && (
                <div className="term-inferred" role="status">
                    <span className="term-inferred-text">
                        <span aria-hidden="true">~</span> resumed the most recent conversation here
                    </span>
                </div>
            )}
            {hold === "resume" && (
                <div className="resume-overlay">
                    <div className="resume-card">
                        {plan?.kind === "hold" &&
                        (plan.reason === "ambiguous" || plan.reason === "in-use-elsewhere") ? (
                            <>
                                <div className="resume-title">
                                    {plan.reason === "ambiguous"
                                        ? "Which conversation is this pane?"
                                        : "This conversation may be open somewhere else"}
                                </div>
                                {lastGone && (
                                    <div className="resume-sub">
                                        The conversation this pane last had is no longer in this folder.
                                    </div>
                                )}
                                <div className="resume-sub">
                                    {plan.reason === "ambiguous" ? (
                                        <>
                                            More than one agent is restored in this folder, so DevDeck
                                            can&rsquo;t tell which conversation belongs to which pane.
                                        </>
                                    ) : (
                                        <>
                                            Something outside DevDeck has written to it since DevDeck
                                            started. Continuing here could open it twice.
                                        </>
                                    )}
                                </div>
                                <ul className="resume-candidates">
                                    {plan.candidates.slice(0, 5).map((id) => {
                                        // Picked on another card since this plan was made (A1).
                                        const other = heldByOther(resumedThisRun, termId, id)
                                        if (other) {
                                            return (
                                                <li key={id}>
                                                    <ClaimedRow
                                                        claim={{ sessionId: id, termId: other }}
                                                        preview={previews[id]}
                                                    />
                                                </li>
                                            )
                                        }
                                        return (
                                        <li key={id}>
                                            {confirming === id ? (
                                                <div className="resume-candidate resume-confirm" role="group">
                                                    <span className="resume-candidate-prompt">
                                                        {previews[id]?.title ||
                                                            previews[id]?.lastPrompt ||
                                                            "A conversation"}
                                                    </span>
                                                    <span className="resume-candidate-when">
                                                        It may be open in another terminal. Continue here anyway?
                                                    </span>
                                                    <span className="resume-confirm-actions">
                                                        <button className="accent" onClick={() => launchCandidate(id)}>
                                                            Continue anyway
                                                        </button>
                                                        <button onClick={() => setConfirming(null)}>Cancel</button>
                                                    </span>
                                                </div>
                                            ) : (
                                                <button className="resume-candidate" onClick={() => resolveCandidate(id)}>
                                                    <CandidateLabel preview={previews[id]} busy={busy.has(id)} />
                                                </button>
                                            )}
                                        </li>
                                        )
                                    })}
                                    {plan.claimed.map((c) => (
                                        <li key={c.sessionId}>
                                            <ClaimedRow claim={c} preview={previews[c.sessionId]} />
                                        </li>
                                    ))}
                                </ul>
                                <div className="resume-actions">
                                    <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                                </div>
                            </>
                        ) : plan?.kind === "hold" && plan.reason === "no-transcripts" ? (
                            <>
                                <div className="resume-title">Start this agent?</div>
                                {lastGone && (
                                    <div className="resume-sub">
                                        The conversation this pane last had is no longer in this folder.
                                    </div>
                                )}
                                <div className="resume-sub">
                                    {plan.claimed.length > 0
                                        ? "Every conversation in this folder is already open in another pane."
                                        : "No previous conversation in this folder."}
                                </div>
                                {plan.claimed.length > 0 && (
                                    <ul className="resume-candidates">
                                        {plan.claimed.map((c) => (
                                            <li key={c.sessionId}>
                                                <ClaimedRow claim={c} preview={previews[c.sessionId]} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                <div className="resume-actions">
                                    <button className="accent" onClick={() => resolveHold("fresh")}>
                                        Start
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                {/* no-support, or the decision has not come back yet: the
                                    pre-existing card, unchanged in behaviour. Two buttons
                                    only when they would run two different commands. Without
                                    `resumeArgs` - claude-yolo, gemini, and any user preset
                                    that has none - `resumeCmd` falls back to `coldCmd`, so
                                    "Resume" and "Start fresh" were the same keystroke behind
                                    different words, over copy promising a conversation that
                                    was about to be discarded. The dead bar below has always
                                    gated on `canResumeAgent`; this card did not. */}
                                <div className="resume-title">
                                    {canResumeAgent ? "Resume this agent session?" : "Start this agent?"}
                                </div>
                                {lastGone && (
                                    <div className="resume-sub">
                                        The conversation this pane last had is no longer in this folder.
                                    </div>
                                )}
                                <div className="resume-sub">
                                    {canResumeAgent
                                        ? "Restored from your last run — its conversation isn't live yet."
                                        : "Restored from your last run. This agent has no resume command, so it starts a new conversation."}
                                </div>
                                <div className="resume-actions">
                                    {canResumeAgent ? (
                                        <>
                                            <button className="accent" onClick={() => resolveHold("resume")}>
                                                Resume
                                            </button>
                                            <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                                        </>
                                    ) : (
                                        <button className="accent" onClick={() => resolveHold("fresh")}>
                                            Start
                                        </button>
                                    )}
                                </div>
                                {resumeCmd && <code className="resume-cmd">{resumeCmd}</code>}
                            </>
                        )}
                    </div>
                </div>
            )}
            {hold === "restart" && (
                <div ref={deadBarRef} className="dead-bar">
                    <span className="dead-bar-text">{deadCopy.text}</span>
                    <div className="dead-bar-actions">
                        {deadCopy.offerSettings && (
                            <button onClick={() => openSettings("terminal")}>Terminal settings</button>
                        )}
                        {canResumeAgent ? (
                            <>
                                <button className="accent" onClick={() => resolveHold("resume")}>
                                    Resume
                                </button>
                                <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                            </>
                        ) : (
                            <button className="accent" onClick={() => resolveHold("restart")}>
                                Restart
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
