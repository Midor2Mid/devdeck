import { describe, it, expect } from "vitest"
import { exitNotice, FASTFAIL, recordExit, exitCodeOf, clearExit, deadBarCopy, recordNeverStarted, neverStartedOf, restartBoundary, restartBoundaryLine, scrollPast, carryText, codeShort, codeLabel } from "../src/renderer/src/termExit"
import {
    exitNotice as sharedNotice,
    FASTFAIL as sharedFastfail
} from "../src/shared/termExit"

// The notice moved to `shared/` so main could stop importing out of `renderer/`
// (the only value import that crossed that boundary; see
// tests/architectureBoundaries.test.ts). The renderer keeps importing it by the
// old path, so the two paths must stay the SAME binding — a hand-written copy
// here is how a phone and a pane start describing one exit two ways, which is
// the whole failure the move exists to prevent. Same pin as
// tests/sharedApproval.test.ts.
describe("the notice moved without changing", () => {
    it("is the same function and the same constant through either path", () => {
        expect(exitNotice).toBe(sharedNotice)
        expect(FASTFAIL).toBe(sharedFastfail)
    })
})

describe("exitNotice", () => {
    it("shows a plain notice on clean exit (code 0)", () => {
        expect(exitNotice(0, true)).toBe("[process exited]")
        expect(exitNotice(0, false)).toBe("[process exited]")
    })

    it("includes the code and hex for a non-zero exit", () => {
        const msg = exitNotice(1, true)
        expect(msg).toContain("process exited: 1")
        expect(msg).toContain("0x1")
    })

    it("adds an antivirus hint for the Windows fast-fail code", () => {
        const msg = exitNotice(FASTFAIL, true)
        expect(msg).toContain("0xC0000409")
        expect(msg.toLowerCase()).toContain("antivirus")
        expect(msg).toContain("Settings → Terminal")
    })

    it("does not show the Windows-specific hint off Windows", () => {
        const msg = exitNotice(FASTFAIL, false)
        expect(msg.toLowerCase()).not.toContain("antivirus")
        // still reports the raw code
        expect(msg).toContain("0xC0000409")
    })

    it("FASTFAIL is the 0xC0000409 fast-fail code as an int32", () => {
        expect(FASTFAIL).toBe(-1073740791)
        expect((FASTFAIL >>> 0).toString(16).toUpperCase()).toBe("C0000409")
    })
})

describe("the per-session exit record", () => {
    it("reads undefined for a session that has not exited", () => {
        clearExit("t-none")
        expect(exitCodeOf("t-none")).toBeUndefined()
    })

    it("records a code and reads it back", () => {
        recordExit("t-1", 1)
        expect(exitCodeOf("t-1")).toBe(1)
        clearExit("t-1")
    })

    // 0 is falsy: every consumer must test `!== undefined`, never truthiness,
    // or a clean exit reads as a running process.
    it("distinguishes a clean exit from no exit at all", () => {
        recordExit("t-0", 0)
        expect(exitCodeOf("t-0")).toBe(0)
        expect(exitCodeOf("t-0")).not.toBeUndefined()
        clearExit("t-0")
    })

    it("clears a session's code", () => {
        recordExit("t-2", FASTFAIL)
        clearExit("t-2")
        expect(exitCodeOf("t-2")).toBeUndefined()
    })
})

describe("deadBarCopy", () => {
    it("says a never-started terminal never started, and offers settings", () => {
        const c = deadBarCopy({ exitCode: 1, neverStarted: true, isWindows: true })
        expect(c.text).toContain("never started")
        expect(c.offerSettings).toBe(true)
    })

    it("names antivirus for a Windows fast-fail kill", () => {
        const c = deadBarCopy({ exitCode: FASTFAIL, neverStarted: false, isWindows: true })
        expect(c.text).toContain("antivirus")
        expect(c.offerSettings).toBe(true)
    })

    it("states the code of a clean exit too", () => {
        expect(deadBarCopy({ exitCode: 0, neverStarted: false, isWindows: true })).toEqual({
            text: "This process exited with code 0. Its output is above.",
            offerSettings: false,
            offerLocate: false,
            restartIsAct: true
        })
    })

    it("a missing folder offers Locate and Restart stops being the act", () => {
        const c = deadBarCopy({ exitCode: undefined, neverStarted: true, missing: "cwd", isWindows: true })
        expect(c.offerLocate).toBe(true)
        expect(c.restartIsAct).toBe(false)
    })

    it("Restart is never the act when restarting repeats the failure", () => {
        for (const c of [
            deadBarCopy({ exitCode: undefined, neverStarted: true, missing: "shell", isWindows: true }),
            deadBarCopy({ exitCode: undefined, neverStarted: true, isWindows: true }),
            deadBarCopy({ exitCode: FASTFAIL, neverStarted: false, isWindows: true })
        ]) {
            expect(c.restartIsAct).toBe(false)
            expect(c.offerLocate).toBe(false)
        }
        expect(deadBarCopy({ exitCode: 1, neverStarted: false, isWindows: true }).restartIsAct).toBe(true)
    })

    it("only drops the code when none was recorded", () => {
        expect(deadBarCopy({ exitCode: undefined, neverStarted: false, isWindows: true }).text).toBe(
            "This process exited. Its output is above."
        )
    })

    it("adds hex for a Windows status code", () => {
        expect(deadBarCopy({ exitCode: -1073741510, neverStarted: false, isWindows: true }).text).toContain(
            "code 0xC000013A"
        )
    })

    it("reports a non-zero code", () => {
        expect(deadBarCopy({ exitCode: 2, neverStarted: false, isWindows: false }).text).toContain("code 2")
    })

    it("forgets never-started with the rest of the exit record", () => {
        recordNeverStarted("x")
        expect(neverStartedOf("x")).toBe(true)
        clearExit("x")
        expect(neverStartedOf("x")).toBe(false)
    })
})

describe("restartBoundary", () => {
    it("is one line carrying the code, clean exit included", () => {
        expect(restartBoundary(0)).toBe("[process exited with code 0]")
        expect(restartBoundary(2)).toBe("[process exited with code 2]")
        expect(restartBoundary(FASTFAIL)).toBe("[process exited with code 0xC0000409]")
        expect(restartBoundary(FASTFAIL)).not.toContain("\n")
    })
})

describe("restart carry", () => {
    it("draws one dim boundary line, with or without a code", () => {
        expect(restartBoundaryLine(5)).toBe("\r\n\x1b[90m[process exited with code 5]\x1b[0m\r\n")
        expect(restartBoundaryLine(undefined)).toBe("\r\n\x1b[90m[process exited]\x1b[0m\r\n")
    })

    it("scrolls one blank row per visible row, then homes the cursor", () => {
        expect(scrollPast(3)).toBe("\r\n\r\n\r\n\x1b[H")
        expect(scrollPast(-1)).toBe("\x1b[H")
    })

    it("carries the screen with the boundary under it, sanitized", () => {
        // An OSC 52 clipboard write must not reach the live terminal on a remount.
        const out = carryText("MARKER\r\n\x1b]52;c;aGk=\x07PS> ", 5)
        expect(out).toContain("MARKER")
        expect(out).not.toContain("]52;")
        expect(out.endsWith("[process exited with code 5]\x1b[0m\r\n")).toBe(true)
    })

    it("carries nothing when the screen held nothing", () => {
        expect(carryText("", 0)).toBe("")
    })
})

// audit2 TERMINAL-20: a missing folder is fixed with Locate, not in Terminal settings.
describe("the dead bar names what was missing", () => {
    it("sends a missing folder to Locate, without the settings button", () => {
        const c = deadBarCopy({ exitCode: 1, neverStarted: true, missing: "cwd", isWindows: true })
        expect(c.text).toMatch(/folder/)
        expect(c.text).toMatch(/Locate/)
        expect(c.offerSettings).toBe(false)
    })
    it("sends a missing shell to Terminal settings", () => {
        const c = deadBarCopy({ exitCode: 1, neverStarted: true, missing: "shell", isWindows: true })
        expect(c.text).toMatch(/shell/)
        expect(c.offerSettings).toBe(true)
    })
})

describe("codeShort", () => {
    it("is the decimal inside 0-255 and the hex outside, as the dead bar's label is", () => {
        expect(codeShort(0)).toBe("0")
        expect(codeShort(3)).toBe("3")
        expect(codeShort(-1073740791)).toBe("0xC0000409")
        // The dead bar and the tile chip read the same string.
        expect(codeLabel(-1073740791)).toBe("0xC0000409")
    })
})
