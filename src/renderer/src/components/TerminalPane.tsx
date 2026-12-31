import { useEffect, useRef, useState } from "react"
import { forgetObservedModel } from "../observedModels"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import { SearchAddon } from "@xterm/addon-search"
import { Unicode11Addon } from "@xterm/addon-unicode11"
import { windowsPtyOption } from "../xtermCompat"
import { noShellMessage } from "../termSettings"
import { paneRegistry } from "../paneRegistry"
import { useSettings, startingLabel, resumeByIdCommand, settingsLoaded } from "../settings"
import { heldByOther, type ResumePlan, type ClaimedConversation } from "../resumePlan"
import { gatherResumePlan } from "../resumeFacts"
import { SHELL, useStore } from "../store"
import { backgroundLine } from "../hookProgress"
import { THEMES, xtermThemeFor } from "../themes"
import { locateProject } from "./FolderNotice"
import { sameDir } from "../../../shared/paths"
import {
    exitCodeOf,
    neverStartedOf,
    neverStartedReason,
    recordExit,
    recordNeverStarted,
    deadBarCopy,
    restartBoundaryLine,
    scrollPast,
    carryText,
    carryOf,
    setCarry
} from "../termExit"
import { SerializeAddon } from "@xterm/addon-serialize"
import { SCROLLBACK_MAX_LINES } from "../../../shared/scrollback"
import { pasteMoreLines } from "../pasteView"
import { isTerminalAutoReply } from "../termReplies"
import { toast } from "../toast"
import { Icon } from "./Icon"
import { ptyCreateOpts } from "../paneSpawn"
import { askHooksConsentNow, shouldAskHooksConsent } from "../hooksConsent"
import { scrollbackKeeper } from "../scrollbackRuntime"
import { isUsableGrid } from "../../../shared/ptyGrid"
import {
    classifyKey,
    cleanCopy,
    hasCopyableText,
    isNonTypingInput,
    consumedInputKind,
    SpawnedShells,
    pasteQuestion,
    pasteShellOf,
    pasteStoppedMessage,
    planPaste,
    type PastePlan
} from "../../../shared/termClipboard"
import type { ClipboardPaste } from "../../../shared/clipboardPaste"
import type { ExchangePreview } from "../../../preload/index"
import { terminalCursorBlink, useReducedMotion } from "../reducedMotion"

/**
 * The shell each pane's live process started with, for quoting pasted paths.
 * Module-level so it survives the pane's remounts (tab and project switches
 * re-attach the same process); forgotten when the process exits.
 */
const spawnedShells = new SpawnedShells()
let spawnedShellsWired = false
function wireSpawnedShells(): void {
    if (spawnedShellsWired) return
    spawnedShellsWired = true
    // One app-wide listener: a pane that is not mounted when its process dies
    // must still drop the record, or its restart would inherit the old shell.
    window.api.pty.onExit(({ id }) => spawnedShells.forget(id))
}

/** A paste waiting for the confirm bar's answer. */
interface PendingPaste {
    text: string
    question: string
    /** The first line, so the question can be answered without guessing. */
    preview: string
    /** Lines after the preview's, so the preview is not mistaken for the paste. */
    more: number
}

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

/**
 * Fit xterm to its box, but only to a grid a laid-out pane could have.
 *
 * `clientWidth` is not enough of a check: it counts `.term-mount`'s padding, so
 * a box the split has mounted but not yet sized reports ~16px, and FitAddon
 * answers that with its 2x1 floor. Forwarding that to the pty destroyed the
 * pane's output (shared/ptyGrid.ts). Skipping it leaves xterm and the pty at
 * their last real size; the ResizeObserver fires again once layout settles.
 * Returns whether a fit happened, so callers resize the pty only after one.
 */
/** How long a new pane's box must hold still before its shell starts, and the most it waits. */
const SETTLE_QUIET_MS = 60
const SETTLE_CAP_MS = 400
/** How long a live pane's box must hold still before xterm refits and the pty is resized. */
const FIT_DEBOUNCE_MS = 120

function fitToUsableGrid(fit: FitAddon): boolean {
    const dims = fit.proposeDimensions()
    if (!dims || !isUsableGrid(dims.cols, dims.rows)) return false
    fit.fit()
    return true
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
    const pasteBarRef = useRef<HTMLDivElement>(null)
    const containerRef = useRef<HTMLDivElement>(null)
    const termRef = useRef<Terminal | null>(null)
    const fitRef = useRef<FitAddon | null>(null)
    // Holds the pty-spawn closure so the resume prompt can launch it after mount.
    // Returns false when the spawn was refused (no shell resolvable).
    const spawnRef = useRef<((cmd?: string) => boolean) | null>(null)
    const fontFamily = useSettings((s) => s.terminal.fontFamily)
    const fontSize = useSettings((s) => s.terminal.fontSize)
    const scrollback = useSettings((s) => s.terminal.scrollback)
    const themeId = useSettings((s) => s.appearance.theme)
    const accent = useSettings((s) => s.appearance.accent)
    // A held pane waits for the user before it launches: a restored session for
    // a resume/fresh choice, a dead one for a restart.
    const hold = useStore((s) => s.paneHold[termId])
    const reduceMotion = useReducedMotion()
    const openSettings = useSettings((s) => s.openSettings)
    // Read at render: `hold` flips to "restart" after the exit is recorded, so
    // the module maps are current whenever the bar is drawn.
    const deadCopy = deadBarCopy({
        exitCode: exitCodeOf(termId),
        neverStarted: neverStartedOf(termId),
        missing: neverStartedReason(termId),
        isWindows: IS_WINDOWS
    })
    const releaseHold = useStore((s) => s.releaseHold)
    // The project this pane's folder belongs to, for the dead bar's Locate…
    // (a string or null, so a stable selector).
    const locateId = useStore((s) => s.projects.find((p) => sameDir(p.path, cwd))?.id ?? null)
    // A string or null, so a stable selector.
    const background = useStore((s) => (s.isHooked(termId) ? backgroundLine(s.hooked[termId]) : null))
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
    // A paste held for the confirm bar (round-9 spec C6, and risky paths). The ref is
    // what the key handler - a closure from mount - reads; the state draws the bar.
    const [pendingPaste, setPendingPaste] = useState<PendingPaste | null>(null)
    const pendingPasteRef = useRef<PendingPaste | null>(null)
    // This pane's own last input to its pty, and whether it was a paste - so a
    // "Paste stopped" toast can say what it dropped (review A-3). `pastingRef`
    // is true only inside our own term.paste calls, whose onData is synchronous.
    const lastOwnInputRef = useRef<{ at: number; kind: "key" | "paste" } | null>(null)
    const pastingRef = useRef(false)
    const pasteToTerm = (term: Terminal, text: string): void => {
        pastingRef.current = true
        try {
            term.paste(text)
        } finally {
            pastingRef.current = false
        }
    }
    const resolvePaste = (send: boolean): void => {
        const pending = pendingPasteRef.current
        pendingPasteRef.current = null
        setPendingPaste(null)
        const term = termRef.current
        if (!term) return
        try {
            if (send && pending) pasteToTerm(term, pending.text)
            term.focus()
        } catch {
            /* pane disposed while the bar was up */
        }
    }
    const resolvePasteRef = useRef(resolvePaste)
    resolvePasteRef.current = resolvePaste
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
        // Restart starts a new process over the old one's output: mark the
        // boundary, then scroll the screen into scrollback so the clear the new
        // process opens with erases blanks (see `scrollPast`). The code is read
        // before the spawn: the new process's first output clears it.
        //
        // That keeps the output in THIS xterm only, and a split or a Grid
        // switch remounts the pane with a new one, into which main replays the
        // live process alone. So the screen is also serialized into the pane's
        // carry, which the remount writes back first (attach, below).
        const term = termRef.current
        if (hold === "restart" && term) {
            const exitCode = exitCodeOf(termId)
            const ser = new SerializeAddon()
            try {
                term.loadAddon(ser)
                setCarry(
                    termId,
                    carryText(
                        ser.serialize({ scrollback: SCROLLBACK_MAX_LINES, excludeModes: true, excludeAltBuffer: true }),
                        exitCode
                    )
                )
            } catch {
                /* nothing carried: a remount shows only the live process, as before */
            } finally {
                ser.dispose()
            }
            // Scrolled past the rows the grid is ABOUT to have: releasing the
            // hold gives back the dead bar's rows, and that refit lands before
            // xterm parses this write - counted at today's height, the new
            // process's clear caught the last few kept lines (the boundary
            // among them) in the grown viewport.
            const mount = containerRef.current
            const rowPx = mount && term.rows > 0 ? mount.clientHeight / term.rows : 0
            // +1: clientHeight includes the mount's padding, so rowPx runs a little high.
            const barRows = rowPx > 0 ? Math.ceil((deadBarRef.current?.offsetHeight ?? 0) / rowPx) + 1 : 0
            term.write(restartBoundaryLine(exitCode) + scrollPast(term.rows + barRows))
        }
        // A refused spawn re-held the pane; releasing it here would drop the
        // dead bar over a pane that still has no process.
        if (!spawn(mode === "resume" ? resumeCmd : mode === "fresh" ? coldCmd : initialCommand)) return
        releaseHold(termId)
        termRef.current?.focus()
    }

    // The latest resolveHold, for the registry's `restart`: that handle is set
    // once, inside the attach effect, and must not keep the first render's `hold`.
    const resolveHoldRef = useRef(resolveHold)
    resolveHoldRef.current = resolveHold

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
        if (!spawn(cmd)) return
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
    const autoResume = async (spawn: (cmd?: string) => boolean): Promise<void> => {
        const agentId0 = useStore.getState().agentOf(termId)
        // After every await: the user may have clicked Start fresh, the pane may
        // have unmounted, or its agent may have changed. Any of those means this
        // decision is about a pane that is no longer waiting for it.
        const stale = (): boolean =>
            !alive.current ||
            useStore.getState().paneHold[termId] !== "resume" ||
            useStore.getState().agentOf(termId) !== agentId0

        // The facts and the plan, shared with Resume all (resumeFacts.ts).
        // Null is a safe degrade: `plan` stays null and the old card stays up.
        const gathered = await gatherResumePlan(termId, stale)
        if (!gathered || stale()) return
        const { plan: decided, preset, paneCwd, transcripts: transcriptList } = gathered
        if (gathered.forgotOwn) setLastGone(true)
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
        if (!spawn(cmd)) return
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
        wireSpawnedShells()

        const term = new Terminal({
            fontFamily: useSettings.getState().terminal.fontFamily,
            fontSize: useSettings.getState().terminal.fontSize,
            cursorBlink: true,
            allowProposedApi: true,
            lineHeight: THEMES[useSettings.getState().appearance.theme].termLineHeight,
            theme: xtermThemeFor(
                THEMES[useSettings.getState().appearance.theme],
                useSettings.getState().appearance.accent
            ),
            scrollback: useSettings.getState().terminal.scrollback,
            windowsPty: windowsPtyOption(),
            // ConPTY does not always repaint the prompt line after a resize,
            // so it is reflowed here as well: xterm's default
            // skips the cursor's line and truncates it to the new width, and a
            // narrowed pane lost the end of its prompt for good.
            reflowCursorLine: true
        })
        const fit = new FitAddon()
        const search = new SearchAddon()
        term.loadAddon(fit)
        term.loadAddon(search)
        // Unicode 11 widths: without them an emoji is measured as one cell,
        // drawn as two, and eats the space after it (audit2 TERMINAL-11).
        term.loadAddon(new Unicode11Addon())
        term.unicode.activeVersion = "11"
        term.open(container)
        termRef.current = term
        fitRef.current = fit
        paneRegistry.set(termId, { term, search })

        // Copy/paste. Every decision is in termClipboard.ts; this wires it up.
        // Clipboard goes through main (the renderer's deny-all permission
        // handler blocks the async Clipboard API).
        //
        // ONE paste path. Ctrl+V, Ctrl+Shift+V, Shift+Insert, right-click and a
        // DOM `paste` event all end in `pasteFromClipboard`, exactly once: the
        // key chords cancel the browser's native paste (so no `paste` event
        // follows), and a `paste` event from anywhere else is caught at capture
        // on the container, before xterm's own listener could paste it a
        // second time, unsanitized.
        //
        // `term.paste()`, not a raw `pty.input()`: xterm wraps the payload in
        // DECSET 2004 brackets when the shell has asked for bracketed paste, so
        // a newline lands on the prompt instead of executing. `planPaste` has
        // already stripped any bracket marker from the clipboard, so pasted
        // text cannot close that bracket early and run the rest as typed.
        const dropPending = (): void => {
            if (!pendingPasteRef.current) return
            pendingPasteRef.current = null
            setPendingPaste(null)
        }
        const deliver = (plan: Extract<PastePlan, { kind: "write" }>): void => {
            const ask = pasteQuestion(
                plan,
                term.modes.bracketedPasteMode,
                useSettings.getState().terminal.confirmMultilinePaste
            )
            if (ask) {
                // Nothing is sent until the bar is answered.
                const pending = { text: plan.text, ...ask, more: pasteMoreLines(plan.text) }
                pendingPasteRef.current = pending
                setPendingPaste(pending)
                // The terminal answers the bar (see the JSX), so it keeps focus.
                term.focus()
                return
            }
            // A newer paste that needs no question supersedes one still waiting.
            dropPending()
            pasteToTerm(term, plan.text)
        }
        // One read at a time: whatever route asks while a read is in flight
        // (a native paste event from a held key, a double right-click) is the
        // same paste, not another one.
        let pasteInFlight = false
        const pasteFromClipboard = (): void => {
            if (pasteInFlight) return
            pasteInFlight = true
            void window.api.clipboard
                .readForPaste()
                .catch((): ClipboardPaste => ({ kind: "error", reason: "unreadable" }))
                .then((r) => {
                    pasteInFlight = false
                    if (!alive.current) return
                    // The shell this pane's live process was spawned with - an
                    // agent pane included, since its shell takes the paste once
                    // the agent exits. Falls back to what a spawn now would use
                    // only for a pane with no process recorded.
                    const settings = useSettings.getState()
                    const shell = pasteShellOf(
                        spawnedShells.shellOf(termId) ?? {
                            shellKind: useStore.getState().termShells[termId] ?? settings.terminal.shell,
                            customShellPath: settings.terminal.customShellPath
                        }
                    )
                    const plan = planPaste(r, shell)
                    if (plan.kind === "toast") toast(plan.message)
                    else if (plan.kind === "write") deliver(plan)
                })
        }
        // xterm's hasSelection() is true for a drag over blank cells, whose text
        // is "" - which made Ctrl+C neither copy nor interrupt (review A S3).
        const selectionText = (): string => {
            // Cheap check first: this runs on every keydown, and xterm clears
            // the selection on input, so it is usually empty.
            if (!term.hasSelection()) return ""
            const sel = term.getSelection()
            return hasCopyableText(sel) ? sel : ""
        }
        // Clearing the selection IS a key copy's success signal - the highlight
        // vanishing is how the user learns it worked. Do it only once the write
        // is confirmed, or a refused clipboard takes the selection away too and
        // leaves nothing to copy by hand.
        const copySelection = (failMessage: string, clearOnSuccess: boolean): void => {
            const sel = selectionText()
            if (!sel) return
            void window.api.clipboard.writeText(cleanCopy(sel)).then((ok) => {
                if (!ok) {
                    toast(failMessage)
                    return
                }
                if (!clearOnSuccess) return
                // The pane can be closed while the write is in flight; xterm
                // throws on a disposed terminal.
                try {
                    term.clearSelection()
                } catch {
                    /* pane went away mid-copy */
                }
            })
        }
        // App-reserved chords must not reach the pty. App.tsx preventDefaults them
        // at window capture, but that doesn't stop xterm from *encoding* them -
        // Ctrl+1 would type a stray byte under the view switch. Returning false
        // means "xterm ignores this key"; the DOM event still propagates, so the
        // app handler (and find-in-terminal) run. Ctrl+K and Ctrl+O are NOT
        // app chords here: in a focused terminal they are the shell's
        // (termClipboard.shellOwnsChord). Keep `isAppChord` in sync with App.tsx.
        term.attachCustomKeyEventHandler((e) => {
            // The multi-line confirm answers from the terminal too, so focus
            // being back in the pane can never send the Enter on to the shell.
            if (pendingPasteRef.current && e.type === "keydown" && !e.ctrlKey && !e.altKey && !e.metaKey) {
                if (e.key === "Enter") {
                    e.preventDefault()
                    resolvePasteRef.current(true)
                    return false
                }
                if (e.key === "Escape") {
                    e.preventDefault()
                    resolvePasteRef.current(false)
                    return false
                }
            }
            const action = classifyKey(e, {
                hasSelection: selectionText() !== "",
                // Read per key press, so the setting applies to open panes.
                ctrlCCopies: useSettings.getState().terminal.ctrlCCopies
            })
            switch (action) {
                case "copy":
                    // No `\x03` on failure either: the selection is still there,
                    // and a second press retries.
                    e.preventDefault()
                    copySelection("Couldn't reach the clipboard - your selection is still there", true)
                    return false
                case "paste":
                    // Cancels the native paste, which would otherwise fire a
                    // `paste` event and deliver the clipboard a second time.
                    e.preventDefault()
                    pasteFromClipboard()
                    return false
                case "paste-repeat":
                    // A held paste chord: cancel the native paste too, or its
                    // `paste` event reaches the capture listener once per repeat.
                    e.preventDefault()
                    return false
                case "app":
                case "swallow":
                    return false
                default:
                    return true
            }
        })
        const onPasteEvent = (e: ClipboardEvent): void => {
            e.preventDefault()
            e.stopPropagation()
            pasteFromClipboard()
        }
        container.addEventListener("paste", onPasteEvent, true)
        const onContextMenu = (e: MouseEvent): void => {
            e.preventDefault()
            // Right-click copies a selection if there is one, else pastes. A
            // silent copy has no success signal to withhold, so the only honest
            // thing to add is the failure: without it the user walks away
            // believing they hold text they do not.
            if (selectionText()) copySelection("Couldn't reach the clipboard - nothing was copied", false)
            else pasteFromClipboard()
        }
        container.addEventListener("contextmenu", onContextMenu)

        const safeFit = (): void => {
            if (!container.clientWidth || !container.clientHeight) return
            try {
                if (!fitToUsableGrid(fit)) return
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
        const offExit = window.api.pty.onExit(({ id }) => {
            if (id !== termId) return
            settleStarting()
            // No line written here: the dead bar says it (with the code), and
            // a restart writes the boundary into the scrollback.
            // A held paste must not land in whatever process replaces this one.
            dropPending()
        })
        // Main cut a long paste short (a key pressed mid-drain): say so here,
        // or the user sees a paste that looks complete and is not.
        const offPasteCancelled = window.api.pty.onPasteCancelled((p) => {
            if (p.id !== termId) return
            // The toast says the key was eaten only when main says it was
            // (Ctrl+C is never consumed: it stops the paste and interrupts).
            // Main's `inputKind` names what was dropped; the pane's own last
            // input is only the fallback for an event without it.
            const kind = consumedInputKind(p.consumedKey, lastOwnInputRef.current, Date.now(), p.inputKind)
            toast(pasteStoppedMessage(p.droppedBytes, p.totalBytes, kind))
        })
        const inputSub = term.onData((data) => {
            // Answering a question by typing the answer is answering it, and
            // this is the only path a keystroke takes to a pty - so it is the
            // only place the store can learn about the commonest act there is.
            // A Set write, no render: see `actedOn` in store.ts.
            useStore.getState().notePaneInput(termId)
            // Typing while a paste waits on the bar cancels the paste, and the
            // keystroke goes on as typed: a later Enter must never confirm a
            // paste the user had stopped looking at, nor append it to a command
            // typed since (review A S4). Confirming clears the ref before its
            // own term.paste arrives here.
            // Replies and mouse reports are not typing: a pointer moving over a
            // mouse-tracking program must not dismiss the question.
            if (pendingPasteRef.current && !isNonTypingInput(data)) dropPending()
            if (!isNonTypingInput(data)) {
                lastOwnInputRef.current = { at: Date.now(), kind: pastingRef.current ? "paste" : "key" }
                // Typing may start an agent again: "the agent has exited" no
                // longer holds once you act in the shell it left behind.
                if (termId in useStore.getState().agentGone) useStore.getState().forgetAgentGone(termId)
            }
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
        // A shell pane's output from the last run (scrollbackKeeper), asked for
        // now so the read overlaps the first frame. Written after the first fit
        // so it wraps at the pane's real width, and before the spawn so the new
        // shell's first bytes land below it. Resolves "" for agent panes and
        // for anything with nothing to show, so they start exactly as before.
        const restoring = scrollbackKeeper.restoreFor(termId)
        let started = false
        let settleTimer: ReturnType<typeof setTimeout> | undefined
        const start = (): void => {
            if (started) return
            started = true
            clearTimeout(startFallback)
            // Wait for the pane's box to stop changing before the first fit and
            // spawn. A split lays its panes out in two steps: measured, a new
            // split's panes sat ~175px wide for ~30ms before reaching ~690px,
            // and a shell spawned in that window drew its first prompt at 18
            // columns - the stray "PS C" fragment left above the real prompt.
            // A timer, not frames, so a minimized window still starts; capped
            // so a pane that never stops resizing still starts.
            const began = performance.now()
            const waitQuiet = (): void => {
                if (!alive.current) return
                const now = performance.now()
                if (now - lastResizeAt >= SETTLE_QUIET_MS || now - began >= SETTLE_CAP_MS) {
                    void restoring.then(attach)
                    return
                }
                settleTimer = setTimeout(waitQuiet, SETTLE_QUIET_MS)
            }
            waitQuiet()
        }
        // When the pane's box last changed size; the mount itself counts.
        let lastResizeAt = performance.now()
        let lastBox = ""
        const attach = (restored: string): void => {
            if (!alive.current) return
            if (container.clientWidth && container.clientHeight) {
                try {
                    fitToUsableGrid(fit)
                } catch {
                    /* noop */
                }
            }
            // Display only: term.write never reaches the pty, and the block is
            // sanitised so it holds nothing xterm would answer through onData.
            // A restarted pane's carry already holds its restored block (it is
            // the whole screen as it stood at the restart), so it replaces it.
            const carried = carryOf(termId)
            if (carried) term.write(carried + scrollPast(term.rows))
            else if (restored) term.write(restored)
            // Spawn (first time) or re-attach + replay (already running).
            // A per-terminal cwd override (e.g. a git worktree) wins over the project dir.
            // For agent terminals, inject the configured model (env) + API key (main
            // decrypts it from agentId + keyEnv); plain shells get neither.
            const spawn = (cmd?: string): boolean => {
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
                    term.write(noShellMessage(shellKind, useSettings.getState().detectedGitBash))
                    // A refused spawn is a pane with no process, and says so in
                    // the same form an exited one does: the dead bar, and the
                    // tab's flat "not running" mark - not a live green dot
                    // (audit2 TERMINAL-12).
                    recordExit(termId, 1)
                    recordNeverStarted(termId, "shell")
                    useStore.setState((s) => ({ paneHold: { ...s.paneHold, [termId]: "restart" as const } }))
                    return false
                }
                // The first process after last run's block starts ConPTY at the
                // cursor instead of clearing over it. Once per pane per run (the
                // keeper hands it out): a remount re-writes the cached block,
                // but a later spawn there is over this run's own screen.
                if (scrollbackKeeper.takeInheritCursor(termId)) opts.inheritCursor = true
                // What this process is started with, for quoting pastes. Only the
                // first record per process sticks (a remount re-attaches).
                spawnedShells.noteSpawn(termId, {
                    shellKind,
                    customShellPath: useSettings.getState().terminal.customShellPath
                })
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
                return true
            }
            spawnRef.current = spawn
            // Resume all (resumeAll.ts) starts a mounted pane through here, so
            // the same spawn - and the same inference marker - as autoResume.
            const handle = paneRegistry.get(termId)
            if (handle)
                handle.resume = (cmd, inferred) => {
                    spawn(cmd)
                    if (inferred) {
                        inferredRef.current = true
                        setInferred(true)
                    }
                }
            // The dead bar's Restart, for the deck key's menu. Only a pane held
            // for restart has one; anything else says so instead of spawning.
            if (handle)
                handle.restart = () => {
                    if (useStore.getState().paneHold[termId] !== "restart") return false
                    resolveHoldRef.current("restart")
                    return true
                }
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

        // The observer's first answer (the mount) fits at once; every later
        // one waits until the box has held still for FIT_DEBOUNCE_MS. A window
        // drag fired a full xterm reflow and a ConPTY resize per pane per frame:
        // measured, 111-219 pty:resize IPCs and 0.8-1.4 s of script per 1.5 s
        // drag at 6-9 panes. Trailing, so the last fit is the exact final size.
        // Font size and the dead / paste bars refit through refit(), which
        // stays immediate, and the first spawn's fit is attach()'s own; a
        // window zoom lands here, one exact fit 120 ms after it settles.
        let roFirst = true
        let fitTimer: ReturnType<typeof setTimeout> | undefined
        const ro = new ResizeObserver(() => {
            const box = `${container.clientWidth}x${container.clientHeight}`
            if (box !== lastBox) {
                lastBox = box
                lastResizeAt = performance.now()
            }
            if (roFirst) {
                roFirst = false
                safeFit()
                return
            }
            clearTimeout(fitTimer)
            fitTimer = setTimeout(() => {
                if (alive.current) safeFit()
            }, FIT_DEBOUNCE_MS)
        })
        ro.observe(container)

        return () => {
            alive.current = false
            offData()
            offExit()
            offPasteCancelled()
            inputSub.dispose()
            clearStartTimers()
            clearTimeout(startFallback)
            clearTimeout(settleTimer)
            clearTimeout(fitTimer)
            ro.disconnect()
            container.removeEventListener("contextmenu", onContextMenu)
            container.removeEventListener("paste", onPasteEvent, true)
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
        const fit = fitRef.current
        if (!c || !term || !fit || !c.clientWidth || !c.clientHeight) return
        try {
            if (!fitToUsableGrid(fit)) return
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

    // Scrollback applies to open panes too; shrinking it drops the oldest lines.
    useEffect(() => {
        const term = termRef.current
        if (term) term.options.scrollback = scrollback
    }, [scrollback])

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

    // The paste question takes rows from the terminal rather than lying over
    // them: laid on top it covered the first two rows - in a fresh pane, the
    // very prompt the paste was about to land on. Measured like the dead bar
    // (its height depends on the pane's width), and the rows come back when
    // it is answered. The grid shrinks from the bottom while the cursor is
    // near the top, and scrolls the top away when it is not, so the prompt
    // stays in view either way.
    const pasting = !!pendingPaste
    useEffect(() => {
        if (!pasting) return
        const bar = pasteBarRef.current
        const pane = paneRef.current
        if (!bar || !pane) return
        const ro = new ResizeObserver(() => {
            pane.style.setProperty("--paste-bar-h", `${bar.offsetHeight}px`)
            refit()
        })
        ro.observe(bar)
        return () => {
            ro.disconnect()
            pane.style.removeProperty("--paste-bar-h")
            refit()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pasting])

    // Show what the dead process printed. The dead bar says that it is dead.
    //
    // Fetched, not pushed: main replays a buffer through `pty:data` on create,
    // but a held pane never calls create, and that stream's handler clears the
    // exit record on any output - a pushed replay would erase the state the tile
    // is displaying.
    //
    // Gated on `bornDead`, not just `hold`: a pane that was mounted and watching
    // when the process died already has every byte in its terminal - fetching
    // and replaying the same corpse here would print the whole session twice.
    useEffect(() => {
        if (hold !== "restart" || !bornDead.current) return
        let on = true
        void window.api.pty
            .buffer(termId)
            .then(({ buffer }) => {
                const term = termRef.current
                if (!on || !term) return
                if (buffer) term.write(buffer)
            })
            .catch(() => undefined) // unknown termId or a main-process throw - nothing to show
        return () => {
            on = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hold, termId])

    // Re-theme the terminal when the app theme or the accent changes: the
    // cursor is the user's accent, not the theme's default.
    useEffect(() => {
        const term = termRef.current
        if (!term) return
        // No process behind a held pane: the cursor stops blinking and takes
        // the ground colour, so nothing claims the pane will read a keystroke.
        // Reduced motion stops the blink too: it is JS, so the CSS that stills
        // everything else never reached it.
        term.options.theme = xtermThemeFor(THEMES[themeId], accent, !!hold)
        term.options.cursorBlink = terminalCursorBlink(!!hold, reduceMotion)
        term.options.lineHeight = THEMES[themeId].termLineHeight
        refit()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [themeId, accent, termId, hold, reduceMotion])

    // Focus the xterm when this pane becomes the active one - but not while
    // held: xterm's `attachCustomKeyEventHandler` returns true for a plain Tab,
    // so a focused terminal swallows it into a corpse that discards it, and the
    // dead bar's Resume/Fresh/Restart buttons become mouse-only. Leaving focus
    // off the terminal lets Tab reach the bar instead.
    //
    // Also when the pane comes back into view, and when a jump lands on it.
    // A pane hidden by another view keeps `focused === true`, so this effect
    // never re-ran on the way back: returning to Terminal (Ctrl+1 after
    // Ctrl+2) left the keyboard on <body> and typed keys went nowhere. The
    // offsetParent check keeps a hidden pane from taking focus it cannot hold.
    // Only a return to the TERMINAL view counts: a Live board pane is the same
    // session, and entering the board must not pull the keyboard off its
    // Approve buttons.
    const view = useStore((s) => s.view)
    const focusTick = useStore((s) => s.paneFocusTick)
    const lastFocus = useRef<{ focused: boolean; hold: unknown; view: string; focusTick: number } | null>(null)
    useEffect(() => {
        const was = lastFocus.current
        lastFocus.current = { focused, hold, view, focusTick }
        if (!focused || hold) return
        const reason =
            !was ||
            !was.focused ||
            was.hold !== hold ||
            was.focusTick !== focusTick ||
            (was.view !== view && view === "terminal")
        if (!reason || !containerRef.current?.offsetParent) return
        termRef.current?.focus()
    }, [focused, hold, view, focusTick])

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
                className={
                    "term-mount" +
                    (hold === "restart" ? " with-dead-bar" : "") +
                    (pendingPaste ? " with-paste-bar" : "")
                }
            />
            {/* No spinner: a static line carries this on its own, reads
                identically under prefers-reduced-motion, and cannot imply
                progress nothing here is measuring. `!hold` so a held pane's
                card or dead bar is never competing with it. */}
            {/* A paste held for a question: several lines into a shell that
                would run each one (C6), or a path no quoting makes safe here.
                Notice-bar grammar: the stripe and glyph carry the state, the
                one accent is the act Enter takes.
                Focus STAYS in the terminal (QA pass 2): the user's eyes and
                cursor are at the prompt, so the terminal's key handler answers
                Enter / Esc, and any other key goes to the pane and cancels the
                paste - one rule, wherever they were typing. The buttons are
                still clickable; their mousedown is cancelled so a click never
                moves focus out of the terminal either. */}
            {pendingPaste && (
                <div
                    ref={pasteBarRef}
                    className="notice-bar term-paste-bar"
                    role="alertdialog"
                    aria-label="Confirm paste"
                    onKeyDown={(e) => {
                        // Only reached if focus was moved onto the bar by hand
                        // (Tab from elsewhere): Enter takes the focused button,
                        // Esc cancels. Normally the terminal answers.
                        if (e.key !== "Enter" && e.key !== "Escape") return
                        e.preventDefault()
                        e.stopPropagation()
                        const onCancel = (e.target as HTMLElement).dataset.pasteAnswer === "cancel"
                        resolvePaste(e.key === "Enter" && !onCancel)
                    }}
                >
                    <Icon name="help" size={14} />
                    {/* The question and the preview on separate lines: run
                        together, "...will run as typed. echo one" read as one
                        sentence. The count says the preview is not the paste. */}
                    <span className="notice-bar-text term-paste-text">
                        <span>{pendingPaste.question}</span>
                        {pendingPaste.preview && (
                            <span className="term-paste-preview">
                                <code>{pendingPaste.preview}</code>
                                {pendingPaste.more > 0 && (
                                    <span className="term-paste-more">
                                        {" "}
                                        +{pendingPaste.more} more line{pendingPaste.more === 1 ? "" : "s"}
                                    </span>
                                )}
                            </span>
                        )}
                    </span>
                    <button
                        type="button"
                        className="notice-bar-action"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => resolvePaste(true)}
                    >
                        Paste
                    </button>
                    <button
                        type="button"
                        className="notice-bar-action secondary"
                        data-paste-answer="cancel"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => resolvePaste(false)}
                    >
                        Cancel
                    </button>
                </div>
            )}
            {!hold && startNotice && (
                <div className="term-starting" role="status">
                    {startNotice === "slow" ? "Still starting" : "Starting"} {startName}…
                </div>
            )}
            {/* What the agent left running when it ended its turn. Said here
                because this is where its prompt sits looking finished. */}
            {!hold && background && (
                <div className="term-background" role="status">
                    {background}
                </div>
            )}
            {!hold && inferred && !background && (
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
                        (plan.reason === "ambiguous" ||
                            plan.reason === "in-use-elsewhere" ||
                            plan.reason === "unrecorded") ? (
                            <>
                                <div className="resume-title">
                                    {plan.reason === "ambiguous" || plan.reason === "unrecorded"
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
                                    ) : plan.reason === "unrecorded" ? (
                                        <>
                                            This pane runs without permission prompts, and DevDeck has
                                            no record of its conversation. Pick one only if you know
                                            it&rsquo;s right: it will continue with prompts off.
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
                        {/* The shell itself is the fault here (killed at start, or not
                            found), so the setting is the fix and takes the frame's one
                            accent; Resume would only meet the same shell again. */}
                        {deadCopy.offerSettings && (
                            <button className="accent" onClick={() => openSettings("terminal")}>Terminal settings</button>
                        )}
                        {canResumeAgent ? (
                            <>
                                <button className={deadCopy.offerSettings ? undefined : "accent"} onClick={() => resolveHold("resume")}>
                                    Resume
                                </button>
                                <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                            </>
                        ) : (
                            <>
                                {/* A ghost, like Restart beside it: the frame's accent is
                                    already on the folder banner's Locate…, the same act. */}
                                {deadCopy.offerLocate && locateId && (
                                    <button onClick={() => void locateProject(locateId)}>
                                        Locate&hellip;
                                    </button>
                                )}
                                <button
                                    className={deadCopy.restartIsAct ? "accent" : undefined}
                                    onClick={() => resolveHold("restart")}
                                >
                                    Restart
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
