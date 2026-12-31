import { describe, it, expect, beforeEach, vi } from "vitest"
import { cleanTail, lastLines } from "../src/shared/tail"
import { detectApproval, detectApprovalBlock } from "../src/shared/approval"

// UX pass 7, item 1: an answered Approve/Deny card came back, live, about 6 s
// later over an idle shell prompt. These are the exact ConPTY bytes the
// auditor's PowerShell fake (FakeB, `ux3fake/agent.ps1`) produced in a
// 120x30 pty, captured with node-pty; only the working-directory path in the
// shell prompt is shortened. Note what follows the option line: not `\r\n`
// but `ESC[10;1H` (cursor-address), and after the answer the agent's output
// is painted with `ESC[12;1H` between lines. Stripping those as "noise" fused
// the old option line and the new output into one line, so the spent menu
// still read as the last thing on screen.
const PROMPT_CHUNKS = [
    "\x1b[?25l\x1b[2J\x1b[m\x1b[HPS C:\\work\\proj>\x1b[1C\x1b]0;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\x07\x1b[?25h",
    "\x1b[?25l\x1b[1;17H> & \x1b[36m'C:/work/agent.ps1'\r\n\x1b[?25h",
    "\x1b[m",
    "Reading src/a.ts ...\r\n",
    "\x07",
    "\x1b[?25l\r\nEdit file src/a.ts\r\nDo you want to make this edit?\r\n  1. Yes\r\n  2. No, and tell Claude what to do differently (esc)\x1b[10;1H\x1b[?25h"
]
// What the pty printed after "1" was written to it.
const AFTER_ANSWER =
    "\x1b[?25lDone. Edited 1 file, created 1 file. All 3 tests passed.\x1b[12;1HNext step: wire the new export into src/index.ts?\r\nPS C:\\work\\proj> \x1b[?25h"

const tailOf = (chunks: string[]): string => lastLines(chunks.reduce((t, c) => cleanTail(t, c, 4000), ""), 16)

describe("the FakeB byte sequence (classifier)", () => {
    it("sees the prompt while it is the last thing on screen", async () => {
        expect(detectApproval(tailOf(PROMPT_CHUNKS))?.question).toBe("Do you want to make this edit?")
    })

    it("does not see a prompt once the agent printed past it", async () => {
        expect(detectApproval(tailOf([...PROMPT_CHUNKS, AFTER_ANSWER]))).toBeNull()
    })

    it("keeps a cursor-addressed line break as a line break", async () => {
        const t = tailOf([...PROMPT_CHUNKS, AFTER_ANSWER])
        expect(t).toContain("2. No, and tell Claude what to do differently (esc)\nDone.")
    })
})

describe("an answered prompt followed by output", () => {
    const MENU = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)"]

    it("one line of output and a shell prompt is not a live prompt", async () => {
        expect(detectApproval([...MENU, "Done.", "PS C:\\work\\proj>"].join("\n"))).toBeNull()
    })

    it("one line of output after a marker-less menu is not live either", async () => {
        const m = ["Allow running this command?", "1. Yes", "2. No"]
        expect(detectApproval([...m, "Done.", "PS C:\\work\\proj>"].join("\n"))).toBeNull()
    })

    it("still allows the TUI's own chrome and key hints below the options", async () => {
        const t = [...MENU, "╰──────────╯", "Esc to cancel · Tab to amend"].join("\n")
        expect(detectApproval(t)?.approve).toBe("1")
    })

    it("still joins an option that the terminal wrapped", async () => {
        const t = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do", "differently (esc)"].join(
            "\n"
        )
        expect(detectApproval(t)?.deny).toBe("\x1b")
    })
})

// Security review of the first fix: a stale or mixed prompt must never read live.
describe("the classifier reads only the menu that ends the screen", () => {
    it("two different menus in one window: question, Approve and Deny all come from the last", async () => {
        const t = [
            "Do you want to delete build/?",
            "1. Yes",
            "2. No, and tell Claude what to do differently (esc)",
            "Deleted build/.",
            "Do you want to run the tests?",
            "1. Run them",
            "2. Skip"
        ].join("\n")
        const r = detectApprovalBlock(t)
        expect(r?.prompt).toEqual({ kind: "menu", question: "Do you want to run the tests?", approve: "1", deny: "2" })
        expect(r?.block).toEqual(["Do you want to run the tests?", "1. Run them", "2. Skip"])
    })

    it("a menu that does not count down to 1 is not a menu", async () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "some output", "3. No, never (esc)"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("output that merely mentions a key under the options is not chrome", async () => {
        const t = [...["Do you want to proceed?", "1. Yes", "2. No (esc)"], "Press enter to continue the build"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("more chrome than a border and a footer is not a live prompt", async () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "───", "───", "───"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("output after a marker-less last option is not absorbed as its wrap", async () => {
        const t = ["Allow running this command?", "1. Yes", "2. No", "Deleted build/."].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("an echoed y/n answer is not a waiting question", async () => {
        expect(detectApproval("Overwrite build/? (y/n) y")).toBeNull()
        expect(detectApproval("Overwrite build/? [y/N]")?.kind).toBe("yesno")
    })
})

// Main's side: the stream the decision registry reads, fed chunk by chunk.
let stream = ""
let streamEnd = 0
vi.mock("../src/main/pty", () => ({
    getTail: (_id: string, n: number): string => lastLines(stream, n),
    tailDigest: (_id: string, n: number): string => "hash:" + lastLines(stream, n),
    tailWindow: (): { text: string; end: number } => ({ text: stream, end: streamEnd }),
    isPasting: (): boolean => false,
    isLivePty: (): boolean => true,
    writePty: (): void => undefined
}))
// The agent-liveness probe forks node-pty's console helper and runs tasklist;
// here it answers whatever the test says.
vi.mock("../src/main/agentAlive", () => ({ agentAlive: async (): Promise<"alive"> => "alive" }))
const { refreshDecision, answerDecision, clearDecision, forgetDecisions } = await import("../src/main/decisions")

function feed(chunk: string): void {
    const before = stream.length
    stream = cleanTail(stream, chunk, Infinity)
    streamEnd += stream.length - before
}

describe("an answered decision cannot come back (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("replays FakeB: answer, agent finishes, session idles at the shell -> no card", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(d).not.toBeNull()
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed(AFTER_ANSWER)
        // The status walk the app makes: working while output arrives, then
        // waiting once it goes quiet. `working` clears the pending decision.
        expect(refreshDecision("t1", "working", true)).toBeNull()
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
        // And the spent id stays refused.
        expect((await answerDecision("t1", d.id, "1")).ok).toBe(false)
    })

    it("refuses the same prompt block when nothing redrew it, even if a status change cleared the pending entry", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        // A keystroke echo or cursor blink changes the tail (and so the old
        // whole-tail id) without drawing the prompt again.
        feed("\x1b[?25l\x1b[?25h ")
        clearDecision("t1")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("appending text to the answered menu's last row does not make it new", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        clearDecision("t1")
        // Bytes on the same row (no line break): the rows' text changes, so any
        // signature of it would too - position does not.
        feed(" differently")
        feed("\x1b[?25l(esc)")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("a menu only partly redrawn after the answer is still refused", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        // Only the last option row repainted (a cursor-addressed redraw).
        feed("\x1b[10;1H  2. No, and tell Claude what to do differently (esc)")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("marks context cut when the char cap split the window's first line", async () => {
        stream = "of a very long command line\nDo you want to proceed?\n1. Yes\n2. No (esc)"
        streamEnd = 9000
        const d = refreshDecision("t1", "attention", true)!
        expect(d.context).toEqual(["of a very long command line"])
        expect(d.contextCut).toBe(true)
    })

    it("offers the same question again when the agent really asks it again", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed("\r\nDone.\r\n")
        expect(refreshDecision("t1", "working", true)).toBeNull()
        feed("\r\nDo you want to make this edit?\r\n  1. Yes\r\n  2. No, and tell Claude what to do differently (esc)")
        const again = refreshDecision("t1", "attention", true)
        expect(again).not.toBeNull()
        expect(again!.id).not.toBe(d.id)
    })
})

// Security pass on the positional rule: it located each row with
// `lastIndexOf(row)`, a SUBSTRING search, so one new row drawn after the answer
// that merely CONTAINED the spent rows' text moved them all "after the answer".
// Output the agent prints (a file it cats) can append a "3." row under the
// answered menu that quotes its question and options; the menu walk accepts
// 3 -> 2 -> 1, and the answered question came back live with Approve = "1".
describe("the positional rule locates rows by line, not by substring (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("a new row quoting the spent menu's rows does not revive it", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed(
            "\r\n3. Do you want to make this edit? 1. Yes 2. No, and tell Claude what to do differently (esc)"
        )
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("a prompt drawn wholly after the answer is still offered", async () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed("\r\nDone.\r\nRun the tests?\r\n  1. Yes\r\n  2. No (esc)")
        expect(refreshDecision("t1", "attention", true)?.question).toBe("Run the tests?")
    })
})

// Review items (functional). Fixture shapes are best-effort transcriptions of
// each TUI's approval layout, not captured bytes: Codex's numbered overlay
// with a "Press enter to confirm or esc to cancel" footer, and Gemini CLI's
// framed "Allow execution of: '…'?" box with a ● pointer.
describe("other agents' menus and footers", () => {
    const CODEX = [
        "Would you like to run the following command?",
        "$ git push origin main",
        "› 1. Yes, proceed (y)",
        "  2. Yes, and don't ask again for this command (a)",
        "  3. No, and tell Codex what to do differently (esc)",
        "Press enter to confirm or esc to cancel"
    ]

    it("reads Codex's menu under its press/or footer", async () => {
        const r = detectApprovalBlock(CODEX.join("\n"))
        expect(r?.prompt).toMatchObject({ kind: "menu", approve: "1", deny: "\x1b" })
        expect(r?.context).toEqual(["Would you like to run the following command?", "$ git push origin main"])
    })

    it("output after Codex's footer is still stale", async () => {
        expect(detectApproval([...CODEX, "Pushed 3 commits."].join("\n"))).toBeNull()
    })

    it("a 'press … or …' line that is not a key hint is not chrome", async () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "Press enter to continue or esc to quit the build"]
        expect(detectApproval(t.join("\n"))).toBeNull()
    })

    it("reads Gemini's framed menu", async () => {
        const t = [
            "╭──────────────────────────────────────────╮",
            "│ ?  Shell  rm -rf build                   │",
            "│                                          │",
            "│ Allow execution of: 'rm'?                │",
            "│                                          │",
            "│ ● 1. Yes, allow once                     │",
            "│   2. Yes, allow always                   │",
            "│   3. No, suggest changes (esc)           │",
            "╰──────────────────────────────────────────╯"
        ].join("\n")
        const r = detectApprovalBlock(t)
        expect(r?.prompt).toEqual({ kind: "menu", question: "Allow execution of: 'rm'?", approve: "1", deny: "\x1b" })
        expect(r?.context).toEqual(["╭──────────────────────────────────────────╮", "?  Shell  rm -rf build"])
    })

    it("text under Gemini's closed box is still stale", async () => {
        const t = ["│ Allow execution of: 'rm'? │", "│ ● 1. Yes, allow once │", "│ 2. No (esc) │", "╰────╯", "Removed build."]
        expect(detectApproval(t.join("\n"))).toBeNull()
    })
})

describe("cursor-addressed repaint fragments under a menu", () => {
    const MENU = "Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No, and tell Claude what to do differently (esc)\r\n╰────────╯\r\nEsc to cancel"

    it("a live menu survives the selection arrow moving several times", async () => {
        // Each press: address the new row, paint the arrow; address the old row, blank it.
        let t = cleanTail("", MENU, 4000)
        for (let i = 0; i < 4; i++) t = cleanTail(t, `\x1b[${5 + (i % 2)};2H❯\x1b[${6 - (i % 2)};2H `, 4000)
        expect(detectApproval(lastLines(t, 16))?.approve).toBe("1")
    })

    it("a fragment with a letter or digit is still output, not chrome", async () => {
        let t = cleanTail("", MENU, 4000)
        t = cleanTail(t, "\x1b[9;1H12s)", 4000)
        expect(detectApproval(lastLines(t, 16))).toBeNull()
    })

    it("a long border is still counted against the chrome cap", async () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "───", "───", "───"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })
})

describe("a pane restart starts a new stream (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("a new process's prompt is not judged by the old process's answer position", async () => {
        const { EventEmitter } = await import("node:events")
        const { forgetOnSpawn } = await import("../src/main/decisions")
        const events = new EventEmitter()
        forgetOnSpawn(events)
        // Old process: long output, a prompt, answered far into the stream.
        feed("x".repeat(3000) + "\r\n")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        // Restart: pty.ts emits "spawn", then resets the stream to 0.
        events.emit("spawn", { id: "t1", file: "pwsh.exe", args: [] })
        stream = ""
        streamEnd = 0
        // New process: its prompt is drawn below the old answer's position, but
        // the stream has already run past it by the time anyone looks.
        feed("Reading src/b.ts ...\r\n")
        feed("\r\nEdit file src/b.ts\r\nDo you want to make this edit?\r\n  1. Yes\r\n  2. No (esc)")
        // Blank rows (a TUI clearing below its box) carry the end past it.
        feed("\r\n".repeat(1800))
        expect(streamEnd).toBeGreaterThan(3200)
        expect(refreshDecision("t1", "attention", true)?.question).toBe("Do you want to make this edit?")
    })
})

// Security review of 6292edf's noise filter.
describe("short rows are content, not noise", () => {
    it("context keeps a short row that carries meaning", async () => {
        for (const row of [">", "|", "&&", ".."]) {
            const r = detectApprovalBlock(["Bash command", row, "Do you want to proceed?", "❯ 1. Yes", "2. No (esc)"].join("\n"))
            expect(r?.context).toEqual(["Bash command", row])
        }
    })

    it("a shell or composer prompt under a menu makes it stale", async () => {
        const MENU = ["Do you want to proceed?", "❯ 1. Yes", "  2. No (esc)"]
        for (const row of ["$", "#", "%", ">", "›", "│ > │", "│ ❯ │", "PS C:\\work>"]) {
            expect(detectApproval([...MENU, row].join("\n"))).toBeNull()
            expect(detectApproval([...MENU, "╰───╯", row].join("\n"))).toBeNull()
        }
    })

    it("a bare ❯ is noise only under a menu that points with ❯", async () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "❯"].join("\n")
        expect(detectApproval(t)).toBeNull()
        expect(detectApproval(["Do you want to proceed?", "❯ 1. Yes", "2. No (esc)", "❯"].join("\n"))?.approve).toBe("1")
    })

    it("a y/n prompt must still be the very last row", async () => {
        expect(detectApproval("Overwrite build/? (y/n)\n❯")).toBeNull()
        expect(detectApproval("Overwrite build/? (y/n)\n$")).toBeNull()
    })
})

describe("a prompt answered by typing into the pane (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("a digit typed at the keyboard spends the decision like a tap", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        noteTypedInput("t1", "1")
        // The menu is still on screen with a byte of noise under it.
        feed("\x1b[?25l ")
        clearDecision("t1")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
        expect((await answerDecision("t1", d.id, "1")).ok).toBe(false)
    })

    it("an arrow key or a mouse report is not an answer", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        noteTypedInput("t1", "\x1b[B")
        noteTypedInput("t1", "\x1b[<0;12;5M")
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })

    it("Enter on a y/n prompt spends it", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        feed("Overwrite build/? (y/n) ")
        const d = refreshDecision("t1", "attention", true)!
        noteTypedInput("t1", "y")
        expect(refreshDecision("t1", "attention", true)?.id).toBe(d.id)
        noteTypedInput("t1", "\r")
        expect(refreshDecision("t1", "attention", true)).toBeNull()
    })
})

// Security review of 5af3fab's typed-input tracking.
describe("typed answers: before any refresh, and through escape sequences (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("an answer typed before any refresh minted a decision is still recorded", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        noteTypedInput("t1", "1")
        feed("\x1b[?25l ")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("arrow then Enter in one chunk answers a menu", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        noteTypedInput("t1", "\x1b[B\r")
        expect((await answerDecision("t1", d.id, "1")).ok).toBe(false)
        expect(refreshDecision("t1", "attention", true)).toBeNull()
    })

    it("a bracketed paste followed by Enter answers a y/n prompt", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        feed("Overwrite build/? (y/n) ")
        noteTypedInput("t1", "\x1b[200~y\x1b[201~\r")
        expect(refreshDecision("t1", "attention", true)).toBeNull()
    })

    it("SS3 arrows, focus and mouse reports alone still do not answer", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        for (const k of ["\x1bOB", "\x1b[I", "\x1b[O", "\x1b[<0;12;5M", "\x1b[M !1"]) noteTypedInput("t1", k)
        expect(await answerDecision("t1", d.id, "1")).toEqual({ ok: true })
    })

    it("Ctrl+C at a menu counts as answered", async () => {
        const { noteTypedInput } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        noteTypedInput("t1", "\x03")
        expect(refreshDecision("t1", "attention", true)).toBeNull()
    })
})

// Security review of 85fe713: the prompt kind is read from the screen, not the cache.
describe("a cached y/n decision does not hide a newer menu (main)", () => {
    beforeEach(() => {
        stream = ""
        streamEnd = 0
        forgetDecisions("t1")
    })

    it("a menu drawn after a cached y/n refuses an upload and records a typed digit", async () => {
        const { noteTypedInput, menuWaiting } = await import("../src/main/decisions")
        feed("Overwrite build/? (y/n) ")
        expect(refreshDecision("t1", "attention", true)?.kind).toBe("yesno")
        // The agent moves on and draws a numbered menu; no refresh runs.
        feed("\r\n")
        PROMPT_CHUNKS.forEach(feed)
        expect(menuWaiting("t1")).toBe(true)
        noteTypedInput("t1", "1")
        clearDecision("t1")
        expect(refreshDecision("t1", "attention", true)).toBeNull()
    })

    it("a cached menu stays a menu while a partial redraw hides it", async () => {
        const { noteTypedInput, menuWaiting } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(d.kind).toBe("menu")
        // A half-drawn repaint: output under the menu, before the next refresh.
        feed("\r\nredrawing")
        expect(menuWaiting("t1")).toBe(true)
        noteTypedInput("t1", "2")
        expect((await answerDecision("t1", d.id, "1")).ok).toBe(false)
    })

    it("a refresh during the partial redraw does not erase the menu", async () => {
        const { menuWaiting } = await import("../src/main/decisions")
        PROMPT_CHUNKS.forEach(feed)
        expect(refreshDecision("t1", "attention", true)?.kind).toBe("menu")
        feed("\r\nredrawing")
        expect(refreshDecision("t1", "attention", true)).toBeNull()
        expect(menuWaiting("t1")).toBe(true)
    })

    it("the menu memory lapses after the grace period and ends with an answer", async () => {
        const { noteTypedInput, menuWaiting } = await import("../src/main/decisions")
        vi.useFakeTimers()
        try {
            PROMPT_CHUNKS.forEach(feed)
            refreshDecision("t1", "attention", true)
            feed("\r\nmoved on")
            refreshDecision("t1", "attention", true)
            vi.advanceTimersByTime(3100)
            expect(menuWaiting("t1")).toBe(false)
            PROMPT_CHUNKS.forEach(feed)
            refreshDecision("t1", "attention", true)
            noteTypedInput("t1", "1")
            feed("\r\nmoved on")
            expect(menuWaiting("t1")).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })
})
