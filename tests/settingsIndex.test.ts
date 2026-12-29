import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { join } from "node:path"
import {
    SECTIONS,
    SETTINGS,
    UNLISTED_SETTING_IDS,
    isSection,
    settingById,
    settingFocusStep
} from "../src/renderer/src/settingsIndex"
import { useSettings } from "../src/renderer/src/settings"
import { paletteSettingRows, rankSettingRows } from "../src/renderer/src/settingsPalette"
import { rankByTier, bestRowIndexDeferring } from "../src/renderer/src/paletteMatch"

/**
 * The registry is hand-written, so this suite is what keeps it true: it reads
 * the Settings modal's source (and the section components it renders) and
 * requires every registered id to be a label there, with the same text - and
 * every static label there to be registered or deliberately unlisted.
 */
const COMPONENTS = join(__dirname, "..", "src", "renderer", "src", "components")
// Every Settings component by name, not a hand list - a new `*Settings*.tsx`
// section is scanned the day it exists. The import check below catches a
// section file named otherwise.
const FILES = readdirSync(COMPONENTS).filter((f) => /Settings.*\.tsx$/.test(f))
const source = FILES.map((f) => readFileSync(join(COMPONENTS, f), "utf8")).join("\n")

/**
 * Every `<label … htmlFor="x" …>…</label>` / `<label … id="x" …>` with a
 * literal id, wherever the attribute sits in the tag (after a className too).
 */
function labels(): Map<string, string> {
    const out = new Map<string, string>()
    const re = /<label\b[^>]*?\s(?:htmlFor|id)="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g
    for (const m of source.matchAll(re)) out.set(m[1], m[2].replace(/&apos;/g, "'").replace(/\s+/g, " ").trim())
    return out
}

describe("settings registry", () => {
    const found = labels()

    it("scans every component the modal imports that renders a label", () => {
        expect(FILES).toContain("SettingsModal.tsx")
        const modal = readFileSync(join(COMPONENTS, "SettingsModal.tsx"), "utf8")
        const imported = [...modal.matchAll(/from "\.\/([A-Za-z]+)"/g)].map((m) => m[1] + ".tsx")
        const withLabels = imported.filter(
            (f) => existsSync(join(COMPONENTS, f)) && /<label\b/.test(readFileSync(join(COMPONENTS, f), "utf8"))
        )
        expect(withLabels.filter((f) => !FILES.includes(f)), "rename to *Settings*.tsx or widen FILES").toEqual([])
    })

    it("finds a label whose id is not its first attribute", () => {
        const re = /<label\b[^>]*?\s(?:htmlFor|id)="([^"]+)"/
        expect(re.exec('<label className="x" htmlFor="set-a">A</label>')?.[1]).toBe("set-a")
    })

    it("finds the modal's labels (the scan itself works)", () => {
        expect(found.size).toBeGreaterThan(20)
        expect(found.get("set-font-family")).toBe("Font family")
    })

    it("every registered setting is a label in the modal, with the same text", () => {
        for (const s of SETTINGS) {
            expect(found.has(s.id), `${s.id} is not a label id in Settings`).toBe(true)
            // `includes`, not equality: Theme's label is an expression that
            // reads "Theme" or "Dark theme" depending on Match system.
            expect(found.get(s.id), `${s.id}'s label`).toContain(s.label)
        }
    })

    it("every htmlFor points at a control that exists", () => {
        for (const s of SETTINGS) {
            if (!source.includes(`htmlFor="${s.id}"`)) continue
            expect(source.includes(`id="${s.id}"`), `no element with id ${s.id}`).toBe(true)
        }
    })

    it("every static label in the modal is registered or deliberately unlisted", () => {
        const known = new Set([...SETTINGS.map((s) => s.id), ...Object.keys(UNLISTED_SETTING_IDS)])
        const missing = [...found.keys()].filter((id) => !known.has(id))
        expect(missing, "register these in settingsIndex.ts, or list them in UNLISTED_SETTING_IDS with why").toEqual([])
        for (const id of Object.keys(UNLISTED_SETTING_IDS)) expect(found.has(id), `${id} is unlisted but gone`).toBe(true)
    })

    it("ids are unique and every section is a real one", () => {
        expect(new Set(SETTINGS.map((s) => s.id)).size).toBe(SETTINGS.length)
        for (const s of SETTINGS) expect(isSection(s.section)).toBe(true)
        expect(settingById("set-font-family")?.section).toBe("terminal")
    })

    it("the modal reads its nav from the registry, not a copy", () => {
        const modal = readFileSync(join(COMPONENTS, "SettingsModal.tsx"), "utf8")
        expect(modal).not.toMatch(/const SECTIONS\b/)
        expect(modal).toMatch(/import \{[^}]*SECTIONS[^}]*\} from "\.\.\/settingsIndex"/)
    })
})

describe("palette setting rows", () => {
    it("one row per section, then one per setting, with unique ids", () => {
        const rows = paletteSettingRows(true)
        expect(rows.length).toBe(SECTIONS.length + SETTINGS.length)
        expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
        expect(rows[1]).toMatchObject({ title: "Settings: Terminal", meta: null, section: "terminal" })
        expect(rows[1].focusId).toBeUndefined()
        expect(rows.find((r) => r.focusId === "set-font-family")).toMatchObject({
            title: "Terminal font family",
            meta: "Terminal"
        })
    })

    it("drops Windows-only rows off Windows", () => {
        expect(paletteSettingRows(false).some((r) => r.focusId === "git-bash-path")).toBe(false)
        expect(paletteSettingRows(true).some((r) => r.focusId === "git-bash-path")).toBe(true)
    })

    it("`font` lists the terminal font family first", () => {
        const ranked = rankByTier(paletteSettingRows(true), "font", (r) => r.hay)
        expect(ranked[0].focusId).toBe("set-font-family")
    })

    it("drops scattered-letter matches when a row matched properly", () => {
        const ids = rankSettingRows(paletteSettingRows(true), "font", 8).map((r) => r.focusId)
        expect(ids).toEqual(["set-font-family", "set-term-font-size", "set-editor-font-size"])
        // "Default agent" reaches f..o..n..t only strewn across its words, which
        // the subsequence span cap now refuses outright (ux 2027-01-01 #5).
        expect(rankByTier(paletteSettingRows(true), "font", (r) => r.hay).some((r) => r.focusId === "set-default-agent")).toBe(false)
    })

    it("keeps scattered-letter matches when nothing matched better, and caps", () => {
        const rows = [{ hay: "Terminal font size" }, { hay: "Tab size" }]
        expect(rankSettingRows(rows, "tfs", 8)).toEqual([{ hay: "Terminal font size" }])
        expect(rankSettingRows(paletteSettingRows(true), "e", 3)).toHaveLength(3)
    })
})

describe("settingFocusStep", () => {
    it("is idle with nothing pending", () => {
        expect(settingFocusStep(null, "editor")).toEqual({ kind: "idle" })
    })
    it("switches to the setting's own section when Settings shows another", () => {
        // Settings open, user clicked Editor in the nav, then picked the font from Ctrl+K.
        expect(settingFocusStep("set-font-family", "editor")).toEqual({ kind: "switch", section: "terminal" })
    })
    it("focuses once on the right section", () => {
        expect(settingFocusStep("set-font-family", "terminal")).toEqual({ kind: "focus" })
    })
    it("drops an id the registry does not know, rather than keeping it pending", () => {
        expect(settingFocusStep("no-such-setting", "terminal")).toEqual({ kind: "drop" })
    })
})

describe("openSettings / closeSettings", () => {
    it("every open is a new request, even to the same section", () => {
        const st = useSettings.getState()
        const before = st.settingsRequest
        st.openSettings("terminal", "set-font-family")
        st.openSettings("terminal", "set-font-family")
        expect(useSettings.getState().settingsRequest).toBe(before + 2)
        expect(useSettings.getState().settingsFocus).toBe("set-font-family")
    })
    it("closing drops a focus request that never landed", () => {
        useSettings.getState().openSettings("terminal", "set-font-family")
        useSettings.getState().closeSettings()
        expect(useSettings.getState()).toMatchObject({ settingsOpen: false, settingsFocus: null })
    })
})

describe("bestRowIndexDeferring", () => {
    type R = { hay: string; tail?: boolean }
    const pick = (rows: R[], q: string): number => bestRowIndexDeferring(rows, q, (r) => r.hay, (r) => !!r.tail)
    const rows: R[] = [
        { hay: "Go to Terminal" },
        { hay: "Live board - every terminal across projects" },
        { hay: "Open a folder in a new tab" },
        { hay: "Terminal font family Terminal", tail: true },
        { hay: "Settings: Terminal", tail: true }
    ]

    it("a tail row does not take the cursor from a real match above it", () => {
        // "Terminal font family" starts with `term`; "Go to Terminal" only has a word starting with it.
        expect(pick(rows, "term")).toBe(0)
    })
    it("a tail row takes the cursor when the rows above only match scattered letters", () => {
        expect(pick(rows, "font")).toBe(3)
    })
    it("a tail row takes the cursor when nothing else matches", () => {
        expect(pick([{ hay: "Open folder" }, { hay: "Minimap", tail: true }], "minimap")).toBe(1)
    })
    it("falls back to 0 when nothing matches", () => {
        expect(pick(rows, "zzzz")).toBe(0)
    })
})
