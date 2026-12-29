import { describe, it, expect } from "vitest"
import { normalizeFamily } from "../src/shared/fontNames"
import { parseFontRegistry, readInstalledFonts, installedFonts, resetInstalledFontsCache } from "../src/main/fonts"
import type { InstalledFonts } from "../src/shared/fontNames"
import { parseFontFamilyList, fontNote } from "../src/renderer/src/fontPresence"
import { system32Exe } from "../src/main/sysExe"

describe("normalizeFamily", () => {
    it("lower-cases, collapses spaces and strips trailing style words", () => {
        expect(normalizeFamily("Cascadia Code Regular")).toBe("cascadia code")
        expect(normalizeFamily("Fira Code Retina")).toBe("fira code")
        expect(normalizeFamily("Consolas Bold Italic")).toBe("consolas")
        expect(normalizeFamily("Segoe UI  Light")).toBe("segoe ui")
        expect(normalizeFamily("JetBrains Mono ExtraBold Italic")).toBe("jetbrains mono")
        expect(normalizeFamily("CONSOLAS")).toBe("consolas")
    })
    it("never strips a family down to nothing", () => {
        expect(normalizeFamily("Light")).toBe("light")
        expect(normalizeFamily("Bold Italic")).toBe("bold")
    })
    it("leaves style words that are not at the end", () => {
        expect(normalizeFamily("Light Mono")).toBe("light mono")
    })
})

const REG = [
    "",
    "HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
    "    Cascadia Mono Regular (TrueType)    REG_SZ    CascadiaMono.ttf",
    "    Consolas (TrueType)    REG_SZ    consola.ttf",
    "    Consolas Bold Italic (TrueType)    REG_SZ    consolaz.ttf",
    "    Fira Code Retina (TrueType)    REG_SZ    C:\\Users\\x\\AppData\\Local\\Microsoft\\Windows\\Fonts\\FiraCode-Retina.ttf",
    "    MS Gothic & MS UI Gothic & MS PGothic (TrueType)    REG_SZ    msgothic.ttc",
    "    Courier 10,12,15 (120)    REG_SZ    COURF.FON",
    "    Modern (All res)    REG_SZ    modern.fon",
    "    Noto Sans (OpenType)    REG_EXPAND_SZ    %SystemRoot%\\Fonts\\noto.otf",
    "    IBM 3270 (TrueType)    REG_SZ    3270-Regular.ttf",
    "    Small Fonts 7,8 (120)    REG_SZ    SMALLE.FON",
    "    Terminal 9    REG_SZ    vgaoem.fon",
    "",
    "HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts\\SomeSubkey",
    ""
].join("\r\n")

describe("parseFontRegistry", () => {
    it("turns value names into normalised family names", () => {
        expect(parseFontRegistry(REG)).toEqual([
            "cascadia mono",
            "consolas",
            "courier",
            "fira code",
            "ibm 3270",
            "modern",
            "ms gothic",
            "ms pgothic",
            "ms ui gothic",
            "noto sans",
            "small fonts",
            "terminal"
        ])
    })
    it("strips a trailing size list from bitmap faces only", () => {
        const one = (line: string): string[] => parseFontRegistry("    " + line)
        expect(one("IBM 3270 (TrueType)    REG_SZ    3270.ttf")).toEqual(["ibm 3270"])
        expect(one("Font 2000 (OpenType)    REG_SZ    f.otf")).toEqual(["font 2000"])
        expect(one("Courier 10,12,15    REG_SZ    COURE.FON")).toEqual(["courier"])
        expect(one("Roman 5 (All res)    REG_SZ    roman.fon")).toEqual(["roman"])
    })
    it("ignores headers, subkeys and blank output", () => {
        expect(parseFontRegistry("")).toEqual([])
        expect(parseFontRegistry("HKEY_CURRENT_USER\\Software\\Foo\r\n")).toEqual([])
    })
})

describe("readInstalledFonts", () => {
    const HKCU_ONLY = "    JetBrains Mono Bold (TrueType)    REG_SZ    C:\\f\\jb.ttf\r\n"
    it("merges HKLM and HKCU", async () => {
        const r = await readInstalledFonts("C:\\Windows\\System32\\reg.exe", async (_exe, key) =>
            key.startsWith("HKLM") ? REG : HKCU_ONLY
        )
        expect(r.state).toBe("known")
        if (r.state === "known") {
            expect(r.families).toContain("jetbrains mono")
            expect(r.families).toContain("consolas")
        }
    })
    it("tolerates a missing HKCU key", async () => {
        const r = await readInstalledFonts("reg.exe", async (_exe, key) => (key.startsWith("HKLM") ? REG : null))
        expect(r.state).toBe("known")
    })
    it("is unknown when HKLM cannot be read, or reg.exe cannot be named", async () => {
        const unreadable = { state: "unknown", reason: "unreadable" }
        expect(await readInstalledFonts("reg.exe", async () => null)).toEqual(unreadable)
        expect(await readInstalledFonts(null)).toEqual(unreadable)
    })
    it("is unknown off Windows, without running anything", async () => {
        expect(await installedFonts("linux")).toEqual({ state: "unknown", reason: "platform" })
        expect(await installedFonts("darwin")).toEqual({ state: "unknown", reason: "platform" })
    })
    it("keeps a known answer for 30 s, shares one read in flight, then asks again", async () => {
        resetInstalledFontsCache()
        let t = 0
        let reads = 0
        const read = async (): Promise<InstalledFonts> => {
            reads++
            return { state: "known", families: ["consolas"] }
        }
        const a = installedFonts("win32", () => t, read)
        const b = installedFonts("win32", () => t, read)
        expect(a).toBe(b)
        await a
        t = 29_999
        await installedFonts("win32", () => t, read)
        expect(reads).toBe(1)
        t = 30_000
        await installedFonts("win32", () => t, read)
        expect(reads).toBe(2)
        resetInstalledFontsCache()
    })
    it("does not keep an unknown answer", async () => {
        resetInstalledFontsCache()
        let reads = 0
        const read = async (): Promise<InstalledFonts> => {
            reads++
            return { state: "unknown", reason: "unreadable" }
        }
        await installedFonts("win32", () => 0, read)
        await installedFonts("win32", () => 0, read)
        expect(reads).toBe(2)
        resetInstalledFontsCache()
    })
    it("resolves reg.exe in System32, not by bare name", () => {
        expect(system32Exe("reg", { SystemRoot: "C:\\Windows" }, "win32")).toBe("C:\\Windows\\System32\\reg.exe")
    })
})

describe("parseFontFamilyList", () => {
    it("splits on commas outside quotes and strips the quotes", () => {
        expect(parseFontFamilyList('"Cascadia Mono", "Cascadia Code", Consolas, monospace')).toEqual([
            { name: "Cascadia Mono", generic: false },
            { name: "Cascadia Code", generic: false },
            { name: "Consolas", generic: false },
            { name: "monospace", generic: true }
        ])
    })
    it("keeps commas inside quotes, handles single quotes and escapes", () => {
        expect(parseFontFamilyList(`'A, B', "C \\" D"`)).toEqual([
            { name: "A, B", generic: false },
            { name: 'C " D', generic: false }
        ])
    })
    it("collapses whitespace in unquoted names and drops empty entries", () => {
        expect(parseFontFamilyList("  Fira   Code ,, ,Consolas,")).toEqual([
            { name: "Fira Code", generic: false },
            { name: "Consolas", generic: false }
        ])
    })
    it("treats only UNQUOTED keywords as generic", () => {
        expect(parseFontFamilyList('"monospace", Monospace, ui-monospace')).toEqual([
            { name: "monospace", generic: false },
            { name: "Monospace", generic: true },
            { name: "ui-monospace", generic: true }
        ])
    })
    it("runs an unterminated quote to the end", () => {
        expect(parseFontFamilyList('"Fira Code')).toEqual([{ name: "Fira Code", generic: false }])
    })
    it("is empty for an empty value", () => {
        expect(parseFontFamilyList("")).toEqual([])
        expect(parseFontFamilyList(" , ")).toEqual([])
    })
})

describe("fontNote", () => {
    const known = { state: "known" as const, families: ["cascadia mono", "consolas"] }

    it("all installed (case-insensitive, style words stripped)", () => {
        expect(fontNote('"CASCADIA MONO", Consolas Bold, monospace', known)).toEqual({
            kind: "all-installed",
            uses: { name: "CASCADIA MONO", generic: false },
            count: 2
        })
        expect(fontNote("consolas", known)).toEqual({
            kind: "all-installed",
            uses: { name: "consolas", generic: false },
            count: 1
        })
    })
    it("all installed but a generic typed first: the generic draws", () => {
        expect(fontNote("monospace, Consolas", known)).toEqual({
            kind: "all-installed",
            uses: { name: "monospace", generic: true },
            count: 1
        })
    })
    it("names what is missing and what the terminal falls back to", () => {
        expect(fontNote('"Fira Code", "Cascadia Mono", monospace', known)).toEqual({
            kind: "missing",
            missing: ["Fira Code"],
            uses: { name: "Cascadia Mono", generic: false },
            fallsBack: true
        })
    })
    it("falls back to a generic family when no named font is installed", () => {
        expect(fontNote("Fira Code, Hack, monospace", known)).toEqual({
            kind: "missing",
            missing: ["Fira Code", "Hack"],
            uses: { name: "monospace", generic: true },
            fallsBack: true
        })
    })
    it("stops at the first entry that draws, generic or not", () => {
        // monospace comes before Consolas, so monospace draws.
        expect(fontNote("Fira Code, monospace, Consolas", known)).toMatchObject({
            uses: { name: "monospace", generic: true }
        })
    })
    it("a missing font after the one in use does not fall back", () => {
        expect(fontNote("Consolas, Fira Code", known)).toEqual({
            kind: "missing",
            missing: ["Fira Code"],
            uses: { name: "Consolas", generic: false },
            fallsBack: false
        })
    })
    it("none installed and no generic: the default font", () => {
        expect(fontNote("Fira Code", known)).toEqual({ kind: "missing", missing: ["Fira Code"], uses: null, fallsBack: true })
    })
    it("generic families need no check, even when the check failed", () => {
        expect(fontNote("monospace", known)).toEqual({ kind: "generic-only", generic: "monospace" })
        expect(fontNote("monospace", { state: "unknown", reason: "unreadable" })).toEqual({
            kind: "generic-only",
            generic: "monospace"
        })
    })
    it("unknown when main could not check a named font - never 'missing'", () => {
        expect(fontNote("Consolas, monospace", { state: "unknown", reason: "unreadable" })).toEqual({
            kind: "unknown",
            reason: "unreadable"
        })
        expect(fontNote("Consolas", { state: "unknown", reason: "platform" })).toEqual({
            kind: "unknown",
            reason: "platform"
        })
    })
    it("says nothing about an empty value", () => {
        expect(fontNote("", known)).toBeNull()
    })
})
