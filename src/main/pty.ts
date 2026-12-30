import * as nodePty from "@lydell/node-pty"
import { withResizeFix, isWindowsPowerShell } from "./psResizeFix"
import { createKeyInputSink } from "./psKeyInput"
import { EventEmitter } from "events"
import { statSync } from "fs"
import { spawnSync } from "child_process"
import { system32Exe } from "./sysExe"
import { createHash } from "crypto"
import { cleanTail, appendCleaned, capTail, lastLines, CARRY_MAX, OSC, CSI, OTHER } from "../shared/tail"
import { isUsableGrid } from "../shared/ptyGrid"
import { noteResize, trimSizeLog, type SizeMark } from "../shared/ptySizeLog"
import { createCoalescer } from "./ptyCoalesce"
import { createWriteQueue, type WriteQueue } from "./ptyWriteQueue"

/**
 * A running pty and the tail of what it has printed.
 */
interface Live {
    kind: "live"
    proc: nodePty.IPty
    /**
     * Every write to `proc` goes through this (main/ptyWriteQueue.ts): small
     * writes pass straight through, a big paste is paced out in chunks, and
     * any non-report input during a paste cancels its unwritten rest (closing
     * an open bracket first) and is consumed - except exactly "\x03", which is
     * written. One per process, never per id - a
     * restart over a corpse gets a fresh queue, so the old process's leftover
     * chunks can never be written into its replacement. Closed on exit and kill.
     */
    input: WriteQueue
    /** Rolling tail of output, replayed when a client attaches to this id. */
    buffer: string
    /**
     * The agent this session runs, when it runs one.
     *
     * Main already receives this on `pty:create` (it decrypts that agent's API
     * key from it) and used to throw it away. Keeping it is what lets the close
     * handler answer "is anything still working" without a new IPC channel and
     * without the renderer being asked at teardown time.
     */
    agentId?: string
    /**
     * The directory this pty was actually spawned into - `resolveCwd`'s answer,
     * not `opts.cwd`, which is optional and falls back.
     *
     * Kept because a CLI-declared attention hook arrives out of band and has to
     * be matched to a session (`main/attention.ts`). The exact match is an env
     * var; this is the fallback, and it has to be the cwd DevDeck really used or
     * the comparison is against a value nobody spawned into.
     */
    cwd: string
    /**
     * Where in `buffer` each resize happened (shared/ptySizeLog.ts), so a
     * re-parse of the buffer can follow the sizes the live pane went through
     * instead of replaying every ConPTY repaint at the final size.
     */
    sizes: SizeMark[]
}

/**
 * What is left when the process exits: the output, and why it went.
 *
 * A corpse deliberately has NO `proc` field. The alternative — one type with a
 * `dead: true` flag — leaves every `session.proc.write(...)` compiling and
 * failing at runtime on whichever call site was missed. As a separate shape,
 * the compiler enumerates them instead.
 *
 * It exists because deleting the entry at exit threw away the only record of
 * why a process died: a pane reached from another tab replayed nothing, spawned
 * a fresh shell over the evidence, and looked like it had simply been idle.
 */
interface Corpse {
    kind: "dead"
    buffer: string
    exitCode: number
    diedAt: number
}

type Entry = Live | Corpse

// One entry per terminal id, in the main process. Output is broadcast via
// `ptyEvents` so multiple transports (the Electron window AND remote/mobile
// WebSocket clients) can stream the same session. Each transport replays the
// buffer itself on attach via getBuffer(). A session that exits leaves a corpse
// behind, which lives until the pane is closed or deliberately restarted.
const sessions = new Map<string, Entry>()

// The cleaned tail main classifies from. Kept beside the raw buffer rather than
// derived from it on demand: the raw buffer is bytes mid-escape-sequence, and a
// one-pass clean over a slice of it can cut an escape in half. Fed the same
// chunks the renderer's tail is fed, so the two agree by construction.
const TAIL_CAP = 4000
const tails = new Map<string, string>()
/**
 * Cleaned characters ever appended to each tail since it was last reset: the
 * absolute stream position of the tail's END. The tail is capped, so a line's
 * index in it says nothing on its own; with this, decisions.ts can tell a
 * prompt drawn AFTER an answer from the same prompt still on screen.
 */
const tailEnds = new Map<string, number>()

// When each id's current process was spawned. Kept past exit (a dead pane's
// last run still happened) and replaced on restart; read by observedModel.ts
// as the floor below which a transcript row belongs to some earlier process.
const spawnTimes = new Map<string, number>()

/** When `id`'s current (or last) process was spawned this run; undefined if never. */
export function spawnedAt(id: string): number | undefined {
    return spawnTimes.get(id)
}

// Anchored (no "g" flag, so no lastIndex state) copies of the escape-sequence
// regexes, used only to ask "does the sequence starting here resolve within
// the bytes I already have" - never to strip anything themselves.
const OSC_START = new RegExp("^(?:" + OSC.source + ")")
const CSI_START = new RegExp("^(?:" + CSI.source + ")")
const OTHER_START = new RegExp("^(?:" + OTHER.source + ")")

// Raw bytes held back from a session's tail because they might be an escape
// sequence a chunk boundary cut in half. cleanTail's own control-char strip
// treats an unresolved ESC as a stray byte and deletes it outright - correct
// for real noise, fatal for a sequence that simply hasn't finished arriving:
// the ESC is gone before the rest of the sequence lands, and what's left
// renders as literal bracket-and-digit text. Held raw here until it resolves
// into a complete match (or, per CARRY_MAX, until it's clearly not one).
const rawCarry = new Map<string, string>()

/**
 * Split newly-arrived raw pty bytes (already prefixed with any carry from the
 * previous chunk) into the prefix that's safe to run through cleanTail now
 * and the suffix to hold for next time.
 *
 * Only the LAST escape byte in `raw` needs checking: anything before it was
 * already resolved in an earlier call, by the same invariant this function
 * maintains. Capped at CARRY_MAX so a lone byte that merely looks like the
 * start of an escape - or a real one these regexes don't recognise, e.g. a
 * DCS string - can't stall a session's tail forever.
 */
function safeSplit(raw: string): { clean: string; carry: string } {
    const idx = raw.lastIndexOf("\x1b")
    if (idx === -1 || raw.length - idx > CARRY_MAX) return { clean: raw, carry: "" }
    const tail = raw.slice(idx)
    if (OSC_START.test(tail) || CSI_START.test(tail) || OTHER_START.test(tail)) {
        return { clean: raw, carry: "" }
    }
    return { clean: raw.slice(0, idx), carry: tail }
}

/**
 * Emits "data" {id,data}, "exit" {id,exitCode,stale} and "spawn" {id,file,args}.
 *
 * "spawn" fires when a shell has been chosen and before it is launched, so a
 * listener learns which executable was tried even when the launch throws.
 *
 * `stale` is true when the id had already been re-spawned before this
 * process's exit fired (a kill followed by a restart, or any other path that
 * replaces a live entry before its predecessor's onExit lands) - the exit is
 * still broadcast (server.ts's remote clients need the notice on a deliberate
 * kill) but describes a process that is no longer the one running under this
 * id.
 */
export const ptyEvents = new EventEmitter()
ptyEvents.setMaxListeners(50)

/**
 * Every live chunk reaches `ptyEvents` "data" through this, batched per pane
 * (ptyCoalesce.ts). Both transports listen there - the window and the remote
 * server - so both get the same batches in the same order. The kept buffer is
 * NOT batched: it is appended the moment a chunk arrives, which is why a
 * replay must use `replayOf`, never `getBuffer`.
 *
 * Every event that means a pane changed state flushes the pane first: exit
 * and a pre-flight death (`endPane`), kill, and resize. Otherwise the last
 * bytes a process printed would land after the event that says it ended.
 */
const coalescer = createCoalescer({
    emit: (id, data) => {
        ptyEvents.emit("data", { id, data })
    }
})

/** Send what a pane is holding and forget its batching state. */
function endPane(id: string): void {
    coalescer.end(id)
}

const BUFFER_CAP = 256 * 1024
// How far past the cap the kept buffer may run before onData trims it.
const BUFFER_SLACK = 64 * 1024

/**
 * Cut a session's kept buffer to BUFFER_CAP, starting at a line break so a
 * replay doesn't begin mid escape-sequence, and shift its resize marks to
 * match. A no-op under the cap; run before anything reads the buffer.
 */
function trimBuffer(e: Entry): void {
    if (e.buffer.length <= BUFFER_CAP) return
    let trimmed = e.buffer.slice(-BUFFER_CAP)
    const nl = trimmed.indexOf("\n")
    if (nl > -1 && nl < 8192) trimmed = trimmed.slice(nl + 1)
    if (e.kind === "live") e.sizes = trimSizeLog(e.sizes, e.buffer.length - trimmed.length)
    e.buffer = trimmed
}

export interface CreateOpts {
    id: string
    cwd?: string
    initialCommand?: string
    shell?: { file: string; args: string[] }
    cols?: number
    rows?: number
    /** Extra env vars merged over the inherited environment (e.g. model, API key). */
    env?: Record<string, string>
    /** Agent this terminal runs, if any. Plain shells leave it undefined. */
    agentId?: string
    /**
     * Start painting at the terminal's cursor instead of clearing the screen
     * (ConPTY's PSEUDOCONSOLE_INHERIT_CURSOR). Set by a shell pane that has
     * just written last run's output: ConPTY otherwise opens with `ESC[2J
     * ESC[H` and paints over it from the top row. Windows only; ignored for
     * agent panes, which never restore.
     */
    inheritCursor?: boolean
}

/** What ConPTY opens an inherit-cursor session with: a cursor-position query (DSR 6). */
export const INHERIT_CURSOR_QUERY = "\x1b[6n"

/**
 * `carry + data` with every cursor-position query removed, and any trailing
 * proper prefix of one (`ESC`, `ESC[`, `ESC[6`) held back as the next carry.
 * For the kept buffer only: the live stream still carries every query.
 */
export function stripCursorQueries(carry: string, data: string): { kept: string; carry: string } {
    const text = (carry + data).split(INHERIT_CURSOR_QUERY).join("")
    for (let n = INHERIT_CURSOR_QUERY.length - 1; n > 0; n--) {
        if (text.endsWith(INHERIT_CURSOR_QUERY.slice(0, n))) return { kept: text.slice(0, -n), carry: text.slice(-n) }
    }
    return { kept: text, carry: "" }
}

/** The shell a pane gets when none is named. Exported so `pty:create` can quote for it. */
export function defaultShell(): { file: string; args: string[] } {
    if (process.platform === "win32") {
        return { file: "powershell.exe", args: ["-NoLogo"] }
    }
    return { file: process.env.SHELL || "/bin/bash", args: [] }
}

/**
 * Environment for a terminal child, derived from DevDeck's own.
 *
 * `NO_COLOR` is stripped. It's the no-color.org convention and chalk checks it
 * *before* anything else, so a single inherited `NO_COLOR=1` makes every Node
 * TUI — Claude Code, Codex, Gemini are all ink/chalk — render flat monochrome no
 * matter what TERM or COLORTERM say. It's meant for pipes and CI, not for a
 * terminal a human is looking at, and DevDeck inherits whatever launched it: a
 * CI shell, a parent agent harness, or a user who set it globally years ago.
 * Someone who wants colourless output can turn it off in the agent's own config;
 * inheriting it silently is just a broken-looking terminal with no explanation.
 *
 * TERM and COLORTERM are set because xterm.js renders 24-bit colour and nothing
 * otherwise tells the child that, leaving it on a 256- or 16-colour ramp. TERM
 * matters more than it looks: node-pty's `name` option sets it on macOS/Linux but
 * conpty ignores it, so on Windows the child inherited whatever the *launcher*
 * happened to export — `xterm-256color` from Git Bash, nothing at all from the
 * Start Menu. Colour support that depends on how you started the app is a bug
 * you can't reproduce on demand. Declaring it here makes it deterministic, and
 * the claim is true: this really is an xterm-compatible 256-colour terminal.
 */
export function terminalEnv(extra?: Record<string, string>): Record<string, string> {
    const env: Record<string, string> = { ...(process.env as Record<string, string>) }
    delete env.NO_COLOR
    env.TERM = "xterm-256color"
    env.COLORTERM = "truecolor"
    return { ...env, ...(extra ?? {}) }
}

export function getBuffer(id: string): string {
    const e = sessions.get(id)
    if (!e) return ""
    trimBuffer(e)
    return e.buffer
}

/**
 * The kept buffer as a replay to ONE newly attached listener: everything
 * except the tail still waiting in the coalescer. That tail is about to go out
 * on the shared "data" stream, which the attaching pane or phone is already
 * subscribed to; replaying it as well would print those bytes twice, and in
 * the wrong order (old bytes after the replay that already showed them).
 *
 * The buffer ends with exactly the pending text in every ordinary case: a
 * chunk whose kept form differs (the inherit-cursor query) is flushed at once
 * in onData, so it is never pending. The one remaining exception is a restart's
 * predecessor still printing under the same id into its own old buffer; then
 * the whole buffer is returned, which is the pre-batching behaviour.
 */
export function replayOf(id: string): string {
    const buf = getBuffer(id)
    const p = coalescer.pending(id)
    return p && buf.endsWith(p) ? buf.slice(0, buf.length - p.length) : buf
}

/** The last `n` non-empty cleaned lines of a session's output. "" if unknown. */
export function getTail(id: string, n: number): string {
    const t = tails.get(id)
    return t ? lastLines(capTail(t, TAIL_CAP), n) : ""
}

/**
 * The capped, cleaned tail and its absolute end position in the session's
 * cleaned stream (see `tailEnds`). `end` restarts at 0 when the tail does.
 */
export function tailWindow(id: string): { text: string; end: number } {
    return { text: capTail(tails.get(id) ?? "", TAIL_CAP), end: tailEnds.get(id) ?? 0 }
}

/** sha256 of exactly what getTail(id, n) returns — binds a decision to a screen. */
export function tailDigest(id: string, n: number): string {
    return createHash("sha256").update(getTail(id, n)).digest("hex")
}

/**
 * A session's output and, if its process has exited, the code it exited with.
 *
 * The read behind `pty:buffer`: a held pane fetches its corpse and writes it
 * into the terminal itself. It must NOT arrive through the `pty:data` stream —
 * the renderer's handler there clears the exit record on any output, so a
 * pushed replay would erase the very thing the pane is displaying.
 *
 * `exitCode` is undefined for a live session and for an id nothing knows about.
 */
export function bufferOf(id: string): { buffer: string; exitCode: number | undefined } {
    const e = sessions.get(id)
    if (!e) return { buffer: "", exitCode: undefined }
    trimBuffer(e)
    return { buffer: e.buffer, exitCode: e.kind === "dead" ? e.exitCode : undefined }
}

/**
 * The directory the child will actually be started in.
 *
 * Resolved once and passed to both the pre-spawn check and the spawn itself, so
 * the path that gets validated is provably the path node-pty receives. A session
 * with no `cwd` still lands somewhere real — the check has to cover that fallback
 * too, because a bogus USERPROFILE crashes exactly the same way.
 */
function resolveCwd(opts: CreateOpts): string {
    return opts.cwd || process.env.USERPROFILE || process.cwd()
}

/**
 * The spawn itself, isolated so its option block stays readable next to the
 * failure handling in `createPty`.
 */
function spawnShell(file: string, args: string[], opts: CreateOpts, cwd: string): nodePty.IPty {
    return nodePty.spawn(file, args, {
        // `xterm-color` is a legacy 8-colour terminfo — a CLI that trusts TERM
        // caps itself at 16 colours, which is a big part of why agent output
        // looks washed out. Windows/conpty ignores `name`, but it *is* TERM on
        // macOS and Linux, so this matters as soon as we ship there.
        name: "xterm-256color",
        cwd,
        // A pane mounted before layout asks for FitAddon's 2x1 floor; spawning
        // ConPTY at that size wraps the banner and first prompt into a column.
        // The pane's first real fit resizes it from the default instead.
        ...(isUsableGrid(opts.cols, opts.rows)
            ? { cols: opts.cols, rows: opts.rows }
            : { cols: 80, rows: 24 }),
        env: terminalEnv(opts.env),
        // The inbox ConPTY, NOT the conpty.dll + OpenConsole.exe node-pty
        // ships. The bundled one was tried for audit2 TERMINAL-5 and reverted:
        // it opens every session with a Device Attributes query (`ESC[c`,
        // measured: `ESC[1t ESC[c ESC[?1004h ESC[?9001h`, no prompt until it
        // is answered). A pane that is not mounted yet (a background tab, a
        // split remount) answers it late from the replayed buffer, and the
        // `ESC[?1;2c` reply reaches PowerShell as typed text - 5 of 5 quickly
        // opened tabs in QA. It also did not fix the resize desync it was
        // brought in for. Explicit, so a node-pty default change can't flip it.
        useConptyDll: false,
        // ConPTY asks the terminal where its cursor is (DSR 6) and waits for
        // the answer; the mounted xterm that requested this replies on its own.
        ...(opts.inheritCursor === true && !opts.agentId && process.platform === "win32"
            ? { conptyInheritCursor: true }
            : {})
    })
}

/**
 * Report a session that never started, through the SAME surface a real death
 * uses: a corpse holding the reason, one `data` event so an attached pane prints
 * it now, and one `exit` event so every consumer (the exit record, the tile, the
 * remote client) learns this session is over instead of waiting forever.
 *
 * Shared by both pre-flight failures — missing shell and missing cwd — because
 * two copies of this drift, and the half that drifts is the half a pane silently
 * stops replaying.
 */
function reportDead(id: string, notice: string, reason: "shell" | "cwd"): void {
    sessions.set(id, { kind: "dead", buffer: notice, exitCode: 1, diedAt: Date.now() })
    // The corpse's buffer is the notice text, not whatever a prior process left
    // behind at this id — the tail must match, or getTail would show a dead
    // process's screen under a corpse that displays this one.
    tails.set(id, cleanTail("", notice, TAIL_CAP))
    tailEnds.set(id, tails.get(id)!.length)
    rawCarry.delete(id)
    // A previous process at this id may still have bytes batched; they are
    // older than this notice and go first.
    endPane(id)
    ptyEvents.emit("data", { id, data: notice })
    // `started: false` is the whole point of this flag: nothing was ever
    // spawned at this id. A real process that runs and exits 1 is
    // indistinguishable from this in the renderer otherwise - both arrive as
    // one data event and one exit - and the renderer needs the difference to
    // decide whether the tab is worth restoring next launch.
    // `reason` decides the pane's way out: a missing folder is fixed with
    // Locate, not in Terminal settings (audit2 TERMINAL-20).
    ptyEvents.emit("exit", { id, exitCode: 1, stale: false, started: false, reason })
}

/**
 * The corpse notice for a cwd we refused to spawn into, in the two states that
 * refusal has.
 *
 * Exported so the wording can be tested without a filesystem: this text is the
 * only thing a user sees when a terminal never starts, and the difference
 * between the two sentences is the difference between a fact about their folder
 * and a fact about our attempt to read it. Neither mentions the shell, which is
 * fine in both cases.
 */
export function cwdNotice(cwd: string, state: "missing" | "unchecked"): string {
    return [
        "",
        "DevDeck could not start this terminal.",
        `  folder: ${cwd}`,
        ...(state === "missing"
            ? [
                  "That folder isn't there right now. It may have been moved or renamed,",
                  "or be on a drive that isn't connected."
              ]
            : [
                  "DevDeck couldn't check that folder, so it won't start a shell there.",
                  "It may be on a drive that isn't connected, or one this account can't read."
              ]),
        ""
    ].join("\r\n")
}

export function createPty(opts: CreateOpts): void {
    const { id } = opts
    // Attaching to a RUNNING session is a no-op; spawning over a corpse is a
    // deliberate restart and must go ahead.
    if (sessions.get(id)?.kind === "live") return

    const chosen = opts.shell?.file ? opts.shell : defaultShell()
    const file = chosen.file
    // Windows PowerShell gets a startup handler that repairs PSReadLine 2.0's
    // input position after a resize (psResizeFix.ts). Never for an agent: its
    // preset runs a command, and its shell is not the user's prompt.
    const args = opts.agentId ? chosen.args : withResizeFix(file, chosen.args)

    // node-pty's Windows agent throws for a missing cwd from inside
    // `WindowsPtyAgent._completePtyConnection` ("Cannot create process, error
    // code: 267") - ASYNCHRONOUSLY, outside the try/catch below, which is why
    // that catch (added for the synchronous missing-SHELL throw) never saw it and
    // the throw landed on Electron's fatal main-process dialog and took the whole
    // app down. Widening the catch cannot reach it. Checking first is the only
    // place this can be caught at all.
    //
    // `isDirectory()` rather than mere existence: a path that resolves to a FILE
    // makes statSync succeed and node-pty throw the same way.
    const cwd = resolveCwd(opts)
    let cwdState: "ok" | "missing" | "unchecked" = "unchecked"
    try {
        cwdState = statSync(cwd).isDirectory() ? "ok" : "missing"
    } catch (e) {
        // A stat that THROWS (permission denied, an unmounted drive, a path
        // longer than the OS accepts) is not proof the folder is gone. It is,
        // however, proof we cannot hand it to node-pty and survive, so it takes
        // the same refusal - but NOT the same sentence. Only the OS answering
        // "nothing there" earns that one. These are the same three states the
        // project probe reports (main/projects.ts), so the terminal and the
        // project chip cannot end up disagreeing about one folder.
        const code = (e as NodeJS.ErrnoException).code
        cwdState = code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unchecked"
    }
    if (cwdState !== "ok") {
        // Deliberately BEFORE the "spawn" notice below: that event feeds the
        // diagnostics record's "what shell actually launched" half, and nothing
        // launched here. The copy names the folder and says nothing about the
        // shell, which in this case is fine — sending the user to Settings ->
        // Terminal to repair a working shell is a wrong diagnosis, and the
        // missing-shell branch's copy does exactly that.
        reportDead(id, cwdNotice(cwd, cwdState), "cwd")
        return
    }

    // Announced before the spawn is attempted, and on the same emitter as
    // "data" and "exit" rather than through an import of the diagnostics
    // module. This is the ONE place that knows which shell won — the renderer's
    // resolution or `defaultShell()` — and a listener that only wants to record
    // it must not become a dependency this module carries. Emitting it before
    // the try/catch is deliberate: a spawn that throws is exactly the case where
    // knowing which file was tried is the whole diagnosis.
    ptyEvents.emit("spawn", { id, file, args })
    let proc: nodePty.IPty
    try {
        proc = spawnShell(file, args, opts, cwd)
    } catch (e) {
        // Experiment E2 (2026-08-29): `nodePty.spawn` throws synchronously for a
        // missing or non-executable shell ("File not found: <path>"), and the
        // throw inside `ipcMain.on("pty:create")` is swallowed whole - main stays
        // healthy and keeps serving IPC, nothing reaches stderr, and no `pty:exit`
        // is ever emitted. The observed symptom is therefore a permanently BLACK
        // PANE that never learns anything, not a crash. So this reports rather
        // than recovers.
        const why = e instanceof Error ? e.message : String(e)
        const notice = [
            "",
            "DevDeck could not start this terminal.",
            `  shell: ${file}`,
            `  error: ${why}`,
            "Pick a different shell in Settings -> Terminal, or fix the path there.",
            ""
        ].join("\r\n")
        reportDead(id, notice, "shell")
        return
    }
    // Windows PowerShell gets non-ASCII text as key events, which PSReadLine
    // 2.0 keeps instead of dropping (psKeyInput.ts). Under the paste queue, so
    // pacing and cancelling still see the text as typed.
    const keys = !opts.agentId && process.platform === "win32" && isWindowsPowerShell(file)
        ? createKeyInputSink((d) => proc.write(d))
        : null
    const queue = createWriteQueue({
        write: keys ? keys.write : (d) => proc.write(d),
        // Same emitter as "data"/"exit"; index.ts forwards it to the window as
        // `pty:pasteCancelled` so the pane can say its paste was cut short.
        onCancel: (c) => ptyEvents.emit("pasteCancelled", { id, ...c }),
        // Forwarded as `pty:pasting` so desktop senders can refuse up front.
        onDrainChange: (pasting) => ptyEvents.emit("pasting", { id, pasting })
    })
    const input: typeof queue = {
        ...queue,
        close: () => {
            queue.close()
            keys?.close()
        }
    }
    const live: Live = {
        kind: "live",
        proc,
        input,
        buffer: "",
        agentId: opts.agentId,
        cwd,
        // The size spawnShell gave ConPTY, which is what its first paint is at.
        sizes: [isUsableGrid(opts.cols, opts.rows) ? { at: 0, cols: opts.cols!, rows: opts.rows! } : { at: 0, cols: 80, rows: 24 }]
    }
    sessions.set(id, live)
    spawnTimes.set(id, Date.now())
    // A restart (spawning over a corpse) reaches here with a fresh, empty
    // buffer above — the tail must reset the same way, or it stays seeded
    // with the dead process's leftover text until 4000 chars of new output
    // push it out. That stale blend is exactly what a later check (comparing
    // tailDigest before firing a keystroke at a live agent) exists to catch.
    tails.set(id, "")
    tailEnds.set(id, 0)
    rawCarry.delete(id)

    // Fires `initialCommand` on the FIRST byte the shell prints, and never on a
    // timer. The 500 ms guess was made in the one process that can see that byte
    // for free: a shell slower than half a second had its command written into a
    // pty that was not reading yet, and the command was simply gone.
    let sentInitial = !opts.initialCommand
    // ConPTY asks the terminal where its cursor is (`ESC[6n`): at the start
    // of an inherit-cursor spawn, and on some ConPTY builds after a resize.
    // The mounted xterm must see each query live and answer it once, but none may be KEPT: every replay of the kept buffer (a
    // remount, a reload, the phone attaching) hands it to a fresh xterm,
    // which answers again, and that `ESC[r;cR` reaches the live shell as a
    // key press (cmd.exe retypes the last command on F3). `queryCarry` holds a
    // chunk's trailing prefix of the query so a split `ESC[6` + `n` is caught.
    let queryCarry = ""
    proc.onData((data) => {
        const stripped = stripCursorQueries(queryCarry, data)
        queryCarry = stripped.carry
        const kept = stripped.kept
        live.buffer += kept
        const { clean, carry } = safeSplit((rawCarry.get(id) ?? "") + data)
        rawCarry.set(id, carry)
        const added = cleanTail("", clean, Infinity)
        tails.set(id, appendCleaned(tails.get(id) ?? "", added, TAIL_CAP))
        tailEnds.set(id, (tailEnds.get(id) ?? 0) + added.length)
        // Trimmed only past the slack, not on every chunk: a flood arrives as
        // thousands of ~180-byte chunks, and a 256 KB copy for each one kept the
        // main thread busy for seconds. Every reader trims to the cap first.
        if (live.buffer.length > BUFFER_CAP + BUFFER_SLACK) trimBuffer(live)
        coalescer.push(id, data)
        // A chunk whose kept form differs (the inherit-cursor query stripped
        // from it) must not sit in a batch: `replayOf` subtracts the batch from
        // the kept buffer, which no longer ends with it. Only the first chunk
        // or two of an inherit-cursor spawn get here.
        if (kept !== data) coalescer.flush(id)
        if (!sentInitial) {
            sentInitial = true
            // Through the queue like everything else, so it cannot interleave
            // with a paste. The queue swallows the throw of a session that died
            // between its first byte and this write.
            input.write(opts.initialCommand + "\r")
        }
    })
    proc.onExit(({ exitCode }) => {
        // Computed once, before anything below reads or changes the map: true
        // when a restart already spawned over this corpse, so the late exit of
        // the process it replaced must not overwrite the fresh session - and,
        // per the doc comment above, must be flagged so a listener doesn't
        // mistake a live id for a dead one either.
        const stale = sessions.get(id) !== live
        // Whatever is still queued was meant for this process, which is gone -
        // stale or not, since the queue belongs to `live`, not to the id.
        input.close()
        if (!stale) {
            trimBuffer(live)
            sessions.set(id, { kind: "dead", buffer: live.buffer, exitCode, diedAt: Date.now() })
        }
        // Last words before the exit. On a stale exit this flushes the NEW
        // session's batch instead, which only sends it a few ms early.
        endPane(id)
        ptyEvents.emit("exit", { id, exitCode, stale, started: true })
    })

}

export function writePty(id: string, data: string): void {
    // Callers are IPC and the remote server, so the types are a hope, not a
    // guarantee: a non-string reaching node-pty is written as whatever it
    // coerces to ("[object Object]") into a live agent.
    if (typeof id !== "string" || typeof data !== "string") return
    const e = sessions.get(id)
    // Nothing is listening on a corpse. Previously this was a throw caught by
    // the caller; now it cannot be written at all.
    if (e?.kind === "live") e.input.write(data)
}

/**
 * True while this session's input queue is pacing out a paste. Any input that
 * arrives now stops the paste and is consumed (main/ptyWriteQueue.ts), so a
 * caller that must not lose its write - the remote decision handler - checks
 * this first and refuses instead of reporting success for swallowed bytes.
 */
/** Whether `id` has a running process to type into (not a corpse, not unknown). */
export function isLivePty(id: string): boolean {
    return sessions.get(id)?.kind === "live"
}

export function isPasting(id: string): boolean {
    const e = sessions.get(id)
    return e?.kind === "live" && e.input.draining()
}

/**
 * The `pty:input` IPC payload, unvalidated. Destructuring it in the handler
 * threw on a null or non-object payload; this ignores anything that is not
 * `{ id: string, data: string }` naming a live session.
 */
export function onPtyInput(payload: unknown): void {
    if (!payload || typeof payload !== "object") return
    const { id, data } = payload as { id?: unknown; data?: unknown }
    if (typeof id !== "string" || typeof data !== "string") return
    writePty(id, data)
}

export function resizePty(id: string, cols: number, rows: number): void {
    // Dropped, not clamped: a degenerate size is a pane that has not been laid
    // out yet, and its real size follows. Passing it on is destructive - ConPTY
    // reflows its screen into it and discards what no longer fits (see
    // shared/ptyGrid.ts). Here as well as in the pane because every transport
    // resizes through this one function.
    if (!isUsableGrid(cols, rows)) return
    const e = sessions.get(id)
    if (e?.kind !== "live") return
    try {
        e.proc.resize(cols, rows)
    } catch {
        /* resize can race with exit */
        return
    }
    trimBuffer(e)
    e.sizes = noteResize(e.sizes, e.buffer.length, cols, rows)
    // Announced so every transport can follow the real grid: a phone that
    // mirrors this pty draws at the host's size, and has to learn when the
    // desktop pane (or another phone) changes it. Bytes printed at the old
    // size go out before the size message that would re-wrap them.
    coalescer.flush(id)
    ptyEvents.emit("resize", { id, cols, rows })
}

/** The resize marks for a live session's kept buffer; [] for a corpse or an unknown id. */
export function sizeLogOf(id: string): SizeMark[] {
    const e = sessions.get(id)
    if (e?.kind !== "live") return []
    trimBuffer(e)
    return e.sizes.map((m) => ({ ...m }))
}

/**
 * The grid a live pty is running at right now, or null for an unknown id or a
 * corpse. A remote client mirrors this rather than imposing its own size, so
 * looking at a session from a phone does not reflow the desktop pane.
 */
export function sizeOf(id: string): { cols: number; rows: number } | null {
    const e = sessions.get(id)
    if (e?.kind !== "live") return null
    return { cols: e.proc.cols, rows: e.proc.rows }
}

/**
 * Whether main has ever spawned this id in this run, live or exited. Lets a
 * remote client tell a tab that has not started yet (no entry: its pane has
 * not mounted since launch) from one whose process has ended.
 */
export function hasSession(id: string): boolean {
    return sessions.has(id)
}

/**
 * A running pty that was started as a plain shell, not an agent preset. The
 * scrollback store accepts snapshots only for these: an agent's CLI replays
 * its own conversation, and a pane that was closed (killPty) has no session,
 * so a snapshot still in flight from the renderer cannot recreate its file.
 */
export function isShellSession(id: string): boolean {
    const e = sessions.get(id)
    return e?.kind === "live" && !e.agentId
}

/**
 * The process id of a running plain-shell session, for the "still running
 * something" check (shellBusy.ts). Undefined for an agent, an exited pane, an
 * unknown id, and the first moment after spawn while node-pty's pid is 0.
 */
export function shellPidOf(id: string): number | undefined {
    const e = sessions.get(id)
    if (e?.kind !== "live" || e.agentId) return undefined
    return e.proc.pid > 0 ? e.proc.pid : undefined
}

/**
 * The pid of the process a live session's pty was spawned with - for an agent
 * pane, the shell its preset command was typed into - or undefined for a
 * corpse, an unknown id, or the first moment after spawn while node-pty's pid
 * is 0. Read by agentAlive.ts, which asks what else is attached to that
 * process's console.
 */
export function ptyPidOf(id: string): number | undefined {
    const e = sessions.get(id)
    if (e?.kind !== "live") return undefined
    return e.proc.pid > 0 ? e.proc.pid : undefined
}

/** The ids of every running plain-shell session. */
export function liveShellIds(): string[] {
    const out: string[] = []
    for (const [id, e] of sessions.entries()) {
        if (e.kind === "live" && !e.agentId) out.push(id)
    }
    return out
}

/**
 * The agent ids of every session still running, one entry per live pty.
 *
 * Duplicates are kept: two panes running the same agent are two pieces of work
 * in flight, and the close prompt counts work, not distinct agents.
 */
export function liveAgents(): string[] {
    const out: string[] = []
    for (const e of sessions.values()) {
        if (e.kind === "live" && e.agentId) out.push(e.agentId)
    }
    return out
}

/**
 * Every session with a process behind it right now, for the hook correlator.
 *
 * Live only, and re-read per hook rather than cached: a session can die between
 * two events of the same agent turn, and a correlator that resolved to a corpse
 * would attribute a live question to a dead pane. Corpses are deliberately
 * absent - `sessions` keeps them (see `Corpse`), and this is the one caller
 * that must not see them.
 */
export function liveSessions(): { id: string; cwd: string; agentId?: string }[] {
    const out: { id: string; cwd: string; agentId?: string }[] = []
    for (const [id, e] of sessions.entries()) {
        if (e.kind === "live") out.push({ id, cwd: e.cwd, agentId: e.agentId })
    }
    return out
}

/**
 * Kill a shell *and everything it started*.
 *
 * `proc.kill()` signals the shell alone. On Windows a conpty shell is routinely
 * the root of a tree — `npm run dev` -> `node` -> a dev server holding a port —
 * and those grandchildren survived every close: the pane vanished, the port
 * stayed bound, and nothing in the UI could explain why the next run failed to
 * bind. `taskkill /T` walks the tree; `/F` is needed because a detached child
 * has no console to receive a polite request on.
 *
 * It must be **synchronous**, right after `proc.kill()` (killEntry). An async
 * `spawn` loses the race with the conpty teardown that kill starts: the shell dies first, its detached children
 * are re-parented, and `taskkill /T` then walks a tree that no longer contains
 * them - which is exactly the leak this is here to stop. Measured, not assumed.
 *
 * Best-effort otherwise: a failed or missing `taskkill` costs nothing, because
 * `proc.kill()` already ran. `pid` is 0 for the first moment after spawn (the
 * conpty handshake is async), and a 0 must never be passed to `taskkill /T`.
 */
function reapTree(proc: nodePty.IPty): void {
    if (process.platform !== "win32") return
    const pid = proc.pid
    if (!pid || pid < 1) return
    const taskkill = system32Exe("taskkill")
    if (!taskkill) return
    try {
        spawnSync(taskkill, ["/T", "/F", "/PID", String(pid)], {
            stdio: "ignore",
            windowsHide: true,
            timeout: 5000
        })
    } catch {
        /* taskkill missing or refused; proc.kill() below still runs */
    }
}

function killEntry(e: Live): void {
    // Before the kill, so no queued chunk is written into a dying process.
    e.input.close()
    // proc.kill() FIRST, then the tree. The other order leaked one conhost.exe
    // per closed pane until DevDeck quit (60 closes: 12 -> 75 conhost, ~0.85 MB
    // private each): taskkill killed the shell, so node-pty's kill found nothing
    // to close and never tore the pseudo-console down. node-pty's kill only
    // starts the conpty teardown, so the shell is still alive when the
    // synchronous taskkill below walks its tree - a `ping -t` grandchild was
    // killed in every measured round (perf-2026-12-30.md, and 20 more rounds
    // before this landed).
    try {
        e.proc.kill()
    } catch {
        /* already dead */
    }
    closeInputPipe(e.proc)
    reapTree(e.proc)
}

/**
 * node-pty's Windows kill (the non-conpty.dll path) marks its input socket
 * unreadable but never destroys it, so every closed pane kept one pipe handle
 * in main until quit: 25 closes, +25 pipe and +44 OS handles; destroying it
 * here, +0 pipe and +19 OS handles, nothing else changed (perf-2027-01-02).
 * It reaches into a private field, so any shape it does not expect is skipped.
 */
export function closeInputPipe(proc: unknown): void {
    try {
        const agent = (proc as { _agent?: { _inSocket?: { destroyed?: boolean; destroy?: () => void } } })._agent
        const sock = agent?._inSocket
        if (sock && !sock.destroyed && typeof sock.destroy === "function") sock.destroy()
    } catch {
        /* not node-pty's Windows agent, or already torn down */
    }
}

export function killPty(id: string): void {
    const e = sessions.get(id)
    if (!e) return
    endPane(id)
    if (e.kind === "live") killEntry(e)
    // A corpse is dropped the same way: this is the pane closing for good.
    sessions.delete(id)
    spawnTimes.delete(id)
    tails.delete(id)
    tailEnds.delete(id)
    rawCarry.delete(id)
}

export function killAll(): void {
    coalescer.endAll()
    for (const e of sessions.values()) {
        if (e.kind !== "live") continue
        killEntry(e)
    }
    sessions.clear()
    tails.clear()
    rawCarry.clear()
}
