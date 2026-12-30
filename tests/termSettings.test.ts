import { describe, it, expect } from "vitest"
import {
    clampInt,
    gitBashAvailability,
    gitBashFile,
    liveDraftValue,
    normalizeTerminalNumbers,
    FONT_SIZE_MAX,
    FONT_SIZE_MIN,
    SCROLLBACK_DEFAULT,
    SCROLLBACK_MAX,
    SCROLLBACK_MIN,
    scrollbackMbPerPane
} from "../src/renderer/src/termSettings"

describe("terminal number settings (audit2 TERMINAL-4/10)", () => {
    it("clamps instead of storing 0 or 200", () => {
        expect(clampInt(0, FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(8)
        expect(clampInt(200, FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(28)
        expect(clampInt("14", FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(14)
        expect(clampInt("", FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(13)
        expect(clampInt(undefined, FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(13)
        expect(clampInt(13.6, FONT_SIZE_MIN, FONT_SIZE_MAX, 13)).toBe(14)
    })

    it("applies a draft live only once it is inside the range", () => {
        expect(liveDraftValue("0", 8, 28)).toBeNull()
        expect(liveDraftValue("1", 8, 28)).toBeNull()
        expect(liveDraftValue("12", 8, 28)).toBe(12)
        expect(liveDraftValue("0200", 8, 28)).toBeNull()
        expect(liveDraftValue("", 8, 28)).toBeNull()
        expect(liveDraftValue("1e1", 8, 28)).toBeNull()
    })

    it("repairs a saved 0 on load and fills a missing scrollback", () => {
        const defaults = { fontSize: 13, scrollback: SCROLLBACK_DEFAULT }
        expect(normalizeTerminalNumbers({ fontSize: 0, scrollback: Number.NaN }, defaults)).toEqual({
            fontSize: 8,
            scrollback: SCROLLBACK_DEFAULT
        })
    })
})

describe("Git Bash resolution (audit2 TERMINAL-3)", () => {
    it("prefers the path set in Settings, else the detected one", () => {
        expect(gitBashFile(" D:\\Git\\bin\\bash.exe ", "C:\\x\\bash.exe")).toBe("D:\\Git\\bin\\bash.exe")
        expect(gitBashFile("", "C:\\x\\bash.exe")).toBe("C:\\x\\bash.exe")
        // A network path is never launched, even when typed.
        expect(gitBashFile("\\\\host\\share\\bash.exe", "C:\\x\\bash.exe")).toBeNull()
    })

    it("keeps not-asked-yet and not-found apart, and launches neither", () => {
        expect(gitBashFile("", undefined)).toBeNull()
        expect(gitBashFile("", null)).toBeNull()
        expect(gitBashAvailability("", undefined)).toEqual({ ok: false, why: expect.stringMatching(/Looking/) })
        expect(gitBashAvailability("", null)).toEqual({ ok: false, why: expect.stringMatching(/not found/) })
        expect(gitBashAvailability("", "C:\\x\\bash.exe")).toEqual({ ok: true })
    })
})

describe("scrollbackMbPerPane", () => {
    it("matches the measured per-pane memory at the default and the max", () => {
        expect(scrollbackMbPerPane(SCROLLBACK_DEFAULT)).toBe(12)
        expect(scrollbackMbPerPane(SCROLLBACK_MAX)).toBe(123)
    })
    it("never says 0 MB at the minimum", () => {
        expect(scrollbackMbPerPane(SCROLLBACK_MIN)).toBe(1)
    })
})
