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
    it("sees the prompt while it is the last thing on screen", () => {
        expect(detectApproval(tailOf(PROMPT_CHUNKS))?.question).toBe("Do you want to make this edit?")
    })

    it("does not see a prompt once the agent printed past it", () => {
        expect(detectApproval(tailOf([...PROMPT_CHUNKS, AFTER_ANSWER]))).toBeNull()
    })

    it("keeps a cursor-addressed line break as a line break", () => {
        const t = tailOf([...PROMPT_CHUNKS, AFTER_ANSWER])
        expect(t).toContain("2. No, and tell Claude what to do differently (esc)\nDone.")
    })
})

describe("an answered prompt followed by output", () => {
    const MENU = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)"]

    it("one line of output and a shell prompt is not a live prompt", () => {
        expect(detectApproval([...MENU, "Done.", "PS C:\\work\\proj>"].join("\n"))).toBeNull()
    })

    it("one line of output after a marker-less menu is not live either", () => {
        const m = ["Allow running this command?", "1. Yes", "2. No"]
        expect(detectApproval([...m, "Done.", "PS C:\\work\\proj>"].join("\n"))).toBeNull()
    })

    it("still allows the TUI's own chrome and key hints below the options", () => {
        const t = [...MENU, "╰──────────╯", "Esc to cancel · Tab to amend"].join("\n")
        expect(detectApproval(t)?.approve).toBe("1")
    })

    it("still joins an option that the terminal wrapped", () => {
        const t = ["Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do", "differently (esc)"].join(
            "\n"
        )
        expect(detectApproval(t)?.deny).toBe("\x1b")
    })
})

// Security review of the first fix: a stale or mixed prompt must never read live.
describe("the classifier reads only the menu that ends the screen", () => {
    it("two different menus in one window: question, Approve and Deny all come from the last", () => {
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

    it("a menu that does not count down to 1 is not a menu", () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "some output", "3. No, never (esc)"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("output that merely mentions a key under the options is not chrome", () => {
        const t = [...["Do you want to proceed?", "1. Yes", "2. No (esc)"], "Press enter to continue the build"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("more chrome than a border and a footer is not a live prompt", () => {
        const t = ["Do you want to proceed?", "1. Yes", "2. No (esc)", "───", "───", "───"].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("output after a marker-less last option is not absorbed as its wrap", () => {
        const t = ["Allow running this command?", "1. Yes", "2. No", "Deleted build/."].join("\n")
        expect(detectApproval(t)).toBeNull()
    })

    it("an echoed y/n answer is not a waiting question", () => {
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

    it("replays FakeB: answer, agent finishes, session idles at the shell -> no card", () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(d).not.toBeNull()
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed(AFTER_ANSWER)
        // The status walk the app makes: working while output arrives, then
        // waiting once it goes quiet. `working` clears the pending decision.
        expect(refreshDecision("t1", "working", true)).toBeNull()
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
        // And the spent id stays refused.
        expect(answerDecision("t1", d.id, "1").ok).toBe(false)
    })

    it("refuses the same prompt block when nothing redrew it, even if a status change cleared the pending entry", () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        // A keystroke echo or cursor blink changes the tail (and so the old
        // whole-tail id) without drawing the prompt again.
        feed("\x1b[?25l\x1b[?25h ")
        clearDecision("t1")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("appending text to the answered menu's last row does not make it new", () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        clearDecision("t1")
        // Bytes on the same row (no line break): the rows' text changes, so any
        // signature of it would too - position does not.
        feed(" differently")
        feed("\x1b[?25l(esc)")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("a menu only partly redrawn after the answer is still refused", () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        // Only the last option row repainted (a cursor-addressed redraw).
        feed("\x1b[10;1H  2. No, and tell Claude what to do differently (esc)")
        expect(refreshDecision("t1", "waiting", true)).toBeNull()
    })

    it("marks context cut when the char cap split the window's first line", () => {
        stream = "of a very long command line\nDo you want to proceed?\n1. Yes\n2. No (esc)"
        streamEnd = 9000
        const d = refreshDecision("t1", "attention", true)!
        expect(d.context).toEqual(["of a very long command line"])
        expect(d.contextCut).toBe(true)
    })

    it("offers the same question again when the agent really asks it again", () => {
        PROMPT_CHUNKS.forEach(feed)
        const d = refreshDecision("t1", "attention", true)!
        expect(answerDecision("t1", d.id, "1")).toEqual({ ok: true })
        feed("\r\nDone.\r\n")
        expect(refreshDecision("t1", "working", true)).toBeNull()
        feed("\r\nDo you want to make this edit?\r\n  1. Yes\r\n  2. No, and tell Claude what to do differently (esc)")
        const again = refreshDecision("t1", "attention", true)
        expect(again).not.toBeNull()
        expect(again!.id).not.toBe(d.id)
    })
})
