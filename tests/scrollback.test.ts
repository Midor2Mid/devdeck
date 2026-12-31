import { describe, it, expect } from "vitest"
import { Terminal } from "@xterm/xterm"
import {
    isScrollbackId,
    utf8Length,
    sanitizeScrollback,
    trimRestoreTail,
    trimRestoreHead,
    capScrollback,
    prepareForDisk,
    squeezeBlankRows,
    enforceFaint,
    restoredBlock,
    dueForCapture,
    RESTORED_HEADING,
    RESTORED_FOOTER,
    RESTORED_HEADING_MANY,
    SESSION_RULE,
    combineRuns,
    SCROLLBACK_MAX_BYTES
} from "../src/shared/scrollback"
import { cpuMs } from "./helpers/cpuTime"

const ESC = "\x1b"

/**
 * CPU ms allowed for the linear-time checks below. The linear code needs well
 * under a second; the quadratic regexes it replaced took 9 s of CPU at a
 * quarter of the size used here, and four times that per doubling.
 */
const LINEAR_CPU_MS = 2000

describe("isScrollbackId", () => {
    it("accepts the ids the store mints", () => {
        expect(isScrollbackId("3f2b9c1e-8d4a-4f6b-9a7e-1c2d3e4f5a6b")).toBe(true)
    })
    it.each([
        "",
        "../x",
        "..\\x",
        "a/b",
        "a\\b",
        "C:x",
        "a.txt",
        "con.",
        "x".repeat(65),
        "a b",
        "é"
    ])("refuses %j", (id) => {
        expect(isScrollbackId(id)).toBe(false)
    })
    it("refuses non-strings", () => {
        expect(isScrollbackId(undefined)).toBe(false)
        expect(isScrollbackId(42)).toBe(false)
        expect(isScrollbackId({ toString: () => "ok" })).toBe(false)
    })
})

describe("utf8Length", () => {
    it("matches TextEncoder", () => {
        for (const s of ["", "abc", "é", "€", "😀", "a😀b€é", "\ud800x"]) {
            expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length)
        }
    })
})

describe("sanitizeScrollback", () => {
    it("keeps text, line breaks, tabs and SGR", () => {
        const s = `${ESC}[31merror${ESC}[0m\r\n\tok ${ESC}[38;5;0mx${ESC}[38:2::1:2:3my${ESC}[m`
        expect(sanitizeScrollback(s)).toBe(s)
    })
    it("keeps the serializer's own cursor moves and erase", () => {
        const s = `a${ESC}[5Cb${ESC}[3Xc${ESC}[1D${ESC}[A${ESC}[B`
        expect(sanitizeScrollback(s)).toBe(s)
    })
    it("drops OSC 52 clipboard writes in both terminators", () => {
        expect(sanitizeScrollback(`a${ESC}]52;c;ZXZpbA==\x07b`)).toBe("ab")
        expect(sanitizeScrollback(`a${ESC}]52;c;ZXZpbA==${ESC}\\b`)).toBe("ab")
    })
    it("drops title changes and hyperlinks", () => {
        expect(sanitizeScrollback(`${ESC}]0;pwned\x07${ESC}]2;t${ESC}\\x`)).toBe("x")
        expect(sanitizeScrollback(`${ESC}]8;;http://e.x${ESC}\\link${ESC}]8;;${ESC}\\`)).toBe("link")
    })
    it("drops mode sets: bracketed paste, mouse, focus, alt screen, app cursor", () => {
        const s = [
            "?2004h",
            "?2004l",
            "?1000h",
            "?1003h",
            "?1004h",
            "?1049h",
            "?1h",
            "4h",
            "?7l"
        ]
            .map((p) => `${ESC}[${p}`)
            .join("")
        expect(sanitizeScrollback(`a${s}b`)).toBe("ab")
    })
    it("drops queries whose answers xterm would type into the new shell", () => {
        // DA1, DA2, DSR/CPR, DECRQM, window report, DECRQSS (DCS)
        const s = `${ESC}[c${ESC}[>c${ESC}[6n${ESC}[5n${ESC}[?2004$p${ESC}[18t${ESC}P$qm${ESC}\\`
        expect(sanitizeScrollback(`x${s}y`)).toBe("xy")
    })
    it("drops absolute positioning, scroll regions, erase-display and RIS", () => {
        const s = `${ESC}[H${ESC}[10;5H${ESC}[2J${ESC}[3J${ESC}[1;5r${ESC}c${ESC}7${ESC}8${ESC}(0${ESC}#8`
        expect(sanitizeScrollback(`x${s}y`)).toBe("xy")
    })
    it("drops 8-bit C1 controls with their payloads", () => {
        expect(sanitizeScrollback("a\x9b?2004hb")).toBe("ab")
        expect(sanitizeScrollback("a\x9d52;c;Zm9v\x07b")).toBe("ab")
        expect(sanitizeScrollback("a\x9d0;t\x9cb")).toBe("ab")
        expect(sanitizeScrollback("a\x90$qm\x9cb")).toBe("ab")
        expect(sanitizeScrollback("a\x9b31mb")).toBe("ab")
        expect(sanitizeScrollback("a\x85b")).toBe("ab")
    })
    it("drops bells and other C0 controls", () => {
        expect(sanitizeScrollback("a\x07\x08\x0e\x0f\x00\x7fb")).toBe("ab")
    })
    it("drops an unterminated sequence at the end", () => {
        expect(sanitizeScrollback(`ok${ESC}]52;c;AAAA`)).toBe("ok")
        expect(sanitizeScrollback(`ok${ESC}[31`)).toBe("ok")
        expect(sanitizeScrollback(`ok${ESC}`)).toBe("ok")
    })
    it("refuses SGR or moves carrying private markers or intermediates", () => {
        expect(sanitizeScrollback(`a${ESC}[?31mb`)).toBe("ab")
        expect(sanitizeScrollback(`a${ESC}[>4;2mb`)).toBe("ab")
        expect(sanitizeScrollback(`a${ESC}[2 qb`)).toBe("ab")
        expect(sanitizeScrollback(`a${ESC}[99999Cb`)).toBe("ab")
    })
    it("is idempotent", () => {
        const s = `x${ESC}]52;c;AA\x07${ESC}[31my${ESC}[?2004h\x9b6n`
        const once = sanitizeScrollback(s)
        expect(sanitizeScrollback(once)).toBe(once)
    })
})

describe("trimRestoreTail", () => {
    it("drops trailing cursor moves, resets and blank lines", () => {
        expect(trimRestoreTail(`PS C:\\> ${ESC}[0m\r\n\r\n${ESC}[2A${ESC}[9C`)).toBe("PS C:\\>")
    })
    it("leaves content alone", () => {
        expect(trimRestoreTail("a\r\nb")).toBe("a\r\nb")
    })
    it("keeps a trailing escape it does not own, and text that only looks like one", () => {
        expect(trimRestoreTail(`a${ESC}[?25h`)).toBe(`a${ESC}[?25h`)
        expect(trimRestoreTail("price [5C")).toBe("price [5C")
        expect(trimRestoreTail(`a${ESC}[12345C`)).toBe(`a${ESC}[12345C`)
    })
    // Security review, round 6: `(...)+$` regexes went quadratic on a long run
    // of moves that is not at the end. The scan is linear in both shapes.
    it("is linear on 200k moves followed by text", () => {
        const s = `${ESC}[1A`.repeat(200_000) + "x"
        let out = ""
        expect(cpuMs(() => (out = trimRestoreTail(s)))).toBeLessThan(LINEAR_CPU_MS)
        expect(out).toBe(s)
    })
    it("is linear on 200k trailing moves", () => {
        const s = "x" + `${ESC}[1A`.repeat(200_000)
        let out = ""
        expect(cpuMs(() => (out = trimRestoreTail(s)))).toBeLessThan(LINEAR_CPU_MS)
        expect(out).toBe("x")
    })
})

describe("adversarial input end to end", () => {
    it("prepareForDisk and restoredBlock stay fast and capped on 200k moves + text", () => {
        const s = `${ESC}[1A`.repeat(200_000) + "x"
        let disk = ""
        let block = ""
        const used = cpuMs(() => {
            disk = prepareForDisk(s)
            block = restoredBlock(s)
        })
        expect(used).toBeLessThan(LINEAR_CPU_MS)
        expect(utf8Length(disk)).toBeLessThanOrEqual(SCROLLBACK_MAX_BYTES)
        expect(disk.endsWith("x")).toBe(true)
        expect(block).toContain(RESTORED_HEADING)
    })
})

describe("trimRestoreHead", () => {
    it("drops blank rows above the first content but keeps its indent", () => {
        expect(trimRestoreHead("\r\n  \r\n\r\n   PS> x\r\n")).toBe("   PS> x\r\n")
    })
    it("leaves content that starts on the first row alone", () => {
        expect(trimRestoreHead("a\r\n")).toBe("a\r\n")
        expect(trimRestoreHead(`${ESC}[31ma`)).toBe(`${ESC}[31ma`)
    })
    it("is linear on a large blank head", () => {
        const s = "\r\n".repeat(500_000) + "x"
        let out = ""
        expect(cpuMs(() => (out = trimRestoreHead(s)))).toBeLessThan(LINEAR_CPU_MS)
        expect(out).toBe("x")
    })
})

describe("capScrollback", () => {
    const lines = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\r\n")

    it("keeps the newest lines", () => {
        const out = capScrollback(lines(10), 3, 1e6)
        expect(out).toBe("line 8\r\nline 9\r\nline 10")
    })
    it("drops whole lines from the top to fit the byte cap", () => {
        const out = capScrollback(lines(100), 1000, 30)
        expect(utf8Length(out)).toBeLessThanOrEqual(30)
        expect(out.endsWith("line 100")).toBe(true)
        expect(out.startsWith("line ")).toBe(true)
    })
    it("keeps the tail of one line longer than the cap, without splitting a character", () => {
        const out = capScrollback("😀".repeat(100), 10, 41)
        expect(utf8Length(out)).toBeLessThanOrEqual(41)
        expect(out).toBe("😀".repeat(10))
    })
    it("never starts mid escape sequence", () => {
        const s = "x".repeat(50) + `${ESC}[38;5;196m` + "y".repeat(20)
        const out = capScrollback(s, 10, 25)
        expect(out.startsWith("5;196m")).toBe(false)
        expect(out.startsWith("196m")).toBe(false)
        expect(out.endsWith("y".repeat(20))).toBe(true)
    })
    it("returns empty for a zero cap", () => {
        expect(capScrollback("abc", 0, 10)).toBe("")
        expect(capScrollback("abc", 10, 0)).toBe("")
    })
    it("defaults to the shipped byte cap", () => {
        const big = ("x".repeat(99) + "\r\n").repeat(4000)
        expect(utf8Length(capScrollback(big))).toBeLessThanOrEqual(SCROLLBACK_MAX_BYTES)
    })
})

describe("prepareForDisk", () => {
    it("sanitises, trims the tail and caps", () => {
        const s = `${ESC}]52;c;AA\x07hello${ESC}[?2004h\r\nPS> ${ESC}[3A${ESC}[5C`
        expect(prepareForDisk(s)).toBe("hello\r\nPS>")
    })
    it("is empty for a pane that printed nothing", () => {
        expect(prepareForDisk(`\r\n\r\n${ESC}[0m${ESC}[2A`)).toBe("")
    })
})

describe("enforceFaint", () => {
    it("follows every SGR with a separate faint, whatever it was", () => {
        for (const sgr of ["0", "", "22", "1;0;31", "31", "38;5;0", "48;2;0;0;0", "0:1", ":", "38:2::1:2:3"]) {
            expect(enforceFaint(`${ESC}[${sgr}m`)).toBe(`${ESC}[${sgr}m${ESC}[2m`)
        }
    })
    it("leaves text without SGR alone", () => {
        expect(enforceFaint("plain")).toBe("plain")
    })
})

/** Whether each cell of `word`'s first occurrence in the buffer is drawn faint. */
function dimCells(t: Terminal, word: string): boolean[] {
    const buf = t.buffer.active
    for (let y = 0; y < buf.length; y++) {
        const line = buf.getLine(y)
        const x = line?.translateToString(true).indexOf(word) ?? -1
        if (!line || x < 0) continue
        return [...word].map((_, i) => !!line.getCell(x + i)?.isDim())
    }
    throw new Error(`${word} not on screen`)
}

describe("restored text in a real xterm", () => {
    // Review S1: colon-form resets are SGR 0 to xterm and beat a parsing approach.
    it("stays faint after colon-form and every other reset", async () => {
        const t = new Terminal({ cols: 80, rows: 24, allowProposedApi: true })
        const body = `old\r\n${ESC}[0:1mLIVE\r\n${ESC}[:mALSO\r\n${ESC}[22mNORM\r\n${ESC}[0;31mRED\r\n${ESC}[38;5;0mIDX`
        await new Promise<void>((r) => t.write(restoredBlock(body), r))
        for (const w of ["old", "LIVE", "ALSO", "NORM", "RED", "IDX"]) {
            expect(dimCells(t, w).every(Boolean), w).toBe(true)
        }
        // The rule under the block is the one thing at full intensity.
        expect(dimCells(t, RESTORED_FOOTER).some(Boolean)).toBe(false)
        t.dispose()
    })
})

describe("restoredBlock", () => {
    it("is empty when nothing was saved", () => {
        expect(restoredBlock("")).toBe("")
        expect(restoredBlock(`\r\n${ESC}[2A`)).toBe("")
    })
    it("frames faint output between a heading and a new-session rule", () => {
        const out = restoredBlock(`${ESC}[31mboom${ESC}[0m\r\nPS>`)
        const head = out.indexOf(RESTORED_HEADING)
        const body = out.indexOf("boom")
        const foot = out.indexOf(RESTORED_FOOTER)
        expect(head).toBeGreaterThan(-1)
        expect(body).toBeGreaterThan(head)
        expect(foot).toBeGreaterThan(body)
        // Faint is on before the body and comes back after the body's reset.
        expect(out).toContain(`${ESC}[0;2m${ESC}[31m${ESC}[2mboom${ESC}[0m${ESC}[2m`)
        // Ends on a fresh line so the new prompt starts clean.
        expect(out.endsWith("\r\n")).toBe(true)
    })
    it("sanitises what it reads back from disk", () => {
        const out = restoredBlock(`ok${ESC}]52;c;AA\x07${ESC}[?2004h${ESC}[6n`)
        expect(out).not.toContain("]52")
        expect(out).not.toContain("?2004")
        expect(out).not.toContain("6n")
    })
})

describe("combineRuns", () => {
    it("keeps the earlier run above a rule, then this run", () => {
        expect(combineRuns("ERROR boom\r\nPS>", "PS>")).toBe(`ERROR boom\r\nPS>${ESC}[0m\r\n${SESSION_RULE}\r\nPS>`)
    })
    it("passes either side through when the other is empty", () => {
        expect(combineRuns("", "now")).toBe("now")
        expect(combineRuns("before", "")).toBe("before")
    })
    it("stays inside the caps, dropping the oldest first", () => {
        const old = "old line\r\n".repeat(30000)
        const out = combineRuns(old, "newest")
        expect(utf8Length(out)).toBeLessThanOrEqual(SCROLLBACK_MAX_BYTES)
        expect(out.endsWith("newest")).toBe(true)
    })
    it("says earlier runs, not last run, when the block spans more than one", () => {
        expect(restoredBlock(combineRuns("a", "b"))).toContain(RESTORED_HEADING_MANY)
        expect(restoredBlock("a")).toContain(RESTORED_HEADING)
        expect(restoredBlock("a")).not.toContain(RESTORED_HEADING_MANY)
    })
})

describe("dueForCapture", () => {
    it("waits for output to go quiet", () => {
        expect(dueForCapture({ first: 0, last: 1000 }, 2000, 2000, 15000)).toBe(false)
        expect(dueForCapture({ first: 0, last: 1000 }, 3000, 2000, 15000)).toBe(true)
    })
    it("does not wait forever on a pane that streams", () => {
        expect(dueForCapture({ first: 0, last: 14999 }, 15000, 2000, 15000)).toBe(true)
    })
})

describe("squeezeBlankRows", () => {
    // The shape of a real restored PowerShell file (audit2 final QA bug 2):
    // each run a prompt, a screenful of bare CR rows, then the last prompt.
    const PROMPT = "PS C:\\q f\\my app>"
    const padded = `${PROMPT} echo A\r\n` + "\r\n".repeat(21) + `A\r\n${PROMPT}${ESC}[0m\r\n${SESSION_RULE}\r\n${PROMPT}\r\n` + "\r\n".repeat(20) + PROMPT

    it("collapses a run of blank rows to one", () => {
        expect(squeezeBlankRows(`a\r\n\r\n\r\n \t\r\n\r\nb`)).toBe(`a\r\n\r\nb`)
        expect(squeezeBlankRows(`a\n\n\n\nb`)).toBe(`a\n\nb`)
    })
    it("keeps single blank rows and every non-blank row", () => {
        const s = `a\r\n\r\nb\r\n  c\r\n\r\nd`
        expect(squeezeBlankRows(s)).toBe(s)
        expect(squeezeBlankRows("")).toBe("")
        expect(squeezeBlankRows("no newline")).toBe("no newline")
    })
    it("keeps a row that carries only a colour change", () => {
        const s = `a\r\n\r\n${ESC}[31m\r\n\r\nb`
        expect(squeezeBlankRows(s)).toBe(s)
    })
    it("leaves no screenful of padding in a restored PowerShell pane", () => {
        const out = restoredBlock(padded)
        expect(out).not.toMatch(/\r\n[ \t\r]*\r\n[ \t\r]*\r\n/)
        expect(out).toContain("A\r\n")
        expect(out.split(PROMPT).length - 1).toBe(4)
        // And the file written next run is squeezed too.
        expect(prepareForDisk(padded).split("\n").length).toBe(8)
    })
    it("is linear on a long run", () => {
        const big = "x\r\n" + "\r\n".repeat(200_000) + "y"
        const t = performance.now()
        expect(squeezeBlankRows(big)).toBe("x\r\n\r\ny")
        expect(performance.now() - t).toBeLessThan(500)
    })
})
