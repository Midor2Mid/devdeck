import { describe, it, expect, vi, beforeEach } from "vitest"
import { spawnSync } from "node:child_process"

// Electron mocked: `nativeTheme` is a plain object, so a test can see exactly
// what main wrote to themeSource and what it read back.
const h = vi.hoisted(() => ({ nt: { themeSource: "system" as string, shouldUseDarkColors: true } }))
vi.mock("electron", () => ({ nativeTheme: h.nt }))

import {
    createOsSchemeWatch,
    parseOsDark,
    parseTitleBarRequest,
    readOsDark,
    readOsDarkSync,
    setTitleBarMode
} from "../src/main/osScheme"
import { regExePath } from "../src/main/gitBash"

const REG_DARK = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\r\n    AppsUseLightTheme    REG_DWORD    0x0\r\n\r\n"
const REG_LIGHT = REG_DARK.replace("0x0", "0x1")

describe("parseOsDark", () => {
    it("reads AppsUseLightTheme: 0 is dark, anything else light", () => {
        expect(parseOsDark(REG_DARK)).toBe(true)
        expect(parseOsDark(REG_LIGHT)).toBe(false)
    })
    it("is null when the value is absent or the output is not text", () => {
        expect(parseOsDark("")).toBeNull()
        expect(parseOsDark("ERROR: The system was unable to find the specified registry key or value.")).toBeNull()
        expect(parseOsDark(undefined)).toBeNull()
        // A different value of the same type is not this one.
        expect(parseOsDark("    SystemUsesLightTheme    REG_DWORD    0x0")).toBeNull()
    })
})

describe("parseTitleBarRequest", () => {
    it("accepts exactly a mode and a boolean", () => {
        expect(parseTitleBarRequest({ mode: "dark", followOs: true })).toEqual({ mode: "dark", followOs: true })
        expect(parseTitleBarRequest({ mode: "light", followOs: false })).toEqual({ mode: "light", followOs: false })
    })
    it("refuses everything else", () => {
        for (const bad of [null, "dark", { mode: "system", followOs: true }, { mode: "dark" }, { mode: "dark", followOs: "yes" }, []]) {
            expect(parseTitleBarRequest(bad)).toBeNull()
        }
    })
})

describe("setTitleBarMode", () => {
    beforeEach(() => {
        h.nt.themeSource = "system"
    })
    it("sets themeSource on Windows", () => {
        setTitleBarMode("light", "win32")
        expect(h.nt.themeSource).toBe("light")
        setTitleBarMode("dark", "win32")
        expect(h.nt.themeSource).toBe("dark")
    })
    it("leaves it at system elsewhere, where it is the only OS-scheme source", () => {
        setTitleBarMode("light", "darwin")
        setTitleBarMode("dark", "linux")
        expect(h.nt.themeSource).toBe("system")
    })
})

describe("reading the OS scheme", () => {
    it("off Windows, is nativeTheme's answer", async () => {
        h.nt.shouldUseDarkColors = false
        expect(readOsDarkSync("linux")).toBe(false)
        h.nt.shouldUseDarkColors = true
        expect(await readOsDark("darwin")).toBe(true)
    })

    it.runIf(process.platform === "win32")("on Windows, agrees with the registry and ignores themeSource", async () => {
        // The real value on this machine, read the same way independently.
        const reg = regExePath()!
        const r = spawnSync(reg.exe, ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "AppsUseLightTheme"], { encoding: "utf8" })
        const expected = parseOsDark(r.stdout) ?? false
        // themeSource and shouldUseDarkColors claim the opposite: the read must not care.
        h.nt.themeSource = expected ? "light" : "dark"
        h.nt.shouldUseDarkColors = !expected
        expect(readOsDarkSync("win32")).toBe(expected)
        expect(await readOsDark("win32")).toBe(expected)
    })
})

describe("createOsSchemeWatch", () => {
    function harness(initial: boolean) {
        let os = initial
        const ticks: (() => void)[] = []
        const changes: boolean[] = []
        const cleared: unknown[] = []
        const w = createOsSchemeWatch(initial, {
            read: async () => os,
            onChange: (d) => changes.push(d),
            setInterval: (fn) => {
                ticks.push(fn)
                return ticks.length
            },
            clearInterval: (h) => cleared.push(h)
        })
        return { w, ticks, changes, cleared, setOs: (d: boolean) => (os = d) }
    }

    it("reads nothing and reports nothing while Match system is off", async () => {
        const t = harness(true)
        t.setOs(false)
        await t.w.poke()
        expect(t.changes).toEqual([])
        expect(t.ticks).toHaveLength(0)
    })

    it("reports a change once, then only further changes", async () => {
        const t = harness(true)
        t.w.setActive(true)
        expect(t.ticks).toHaveLength(1)
        await t.w.poke()
        expect(t.changes).toEqual([])
        t.setOs(false)
        await t.w.poke()
        await t.w.poke()
        expect(t.changes).toEqual([false])
        expect(t.w.current()).toBe(false)
        t.setOs(true)
        t.ticks[0]()
        await new Promise((r) => setTimeout(r, 0))
        expect(t.changes).toEqual([false, true])
    })

    it("stops polling when Match system goes off, and setActive is idempotent", () => {
        const t = harness(false)
        t.w.setActive(true)
        t.w.setActive(true)
        expect(t.ticks).toHaveLength(1)
        t.w.setActive(false)
        t.w.setActive(false)
        expect(t.cleared).toEqual([1])
        expect(t.w.active()).toBe(false)
    })

    it("a failed read keeps the last value and reports nothing", async () => {
        const changes: boolean[] = []
        const w = createOsSchemeWatch(true, {
            read: () => Promise.reject(new Error("reg.exe killed")),
            onChange: (d) => changes.push(d),
            setInterval: () => 1,
            clearInterval: () => {}
        })
        w.setActive(true)
        await w.poke()
        expect(changes).toEqual([])
        expect(w.current()).toBe(true)
    })
})
