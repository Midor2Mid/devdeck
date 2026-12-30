import { describe, it, expect } from "vitest"
import { bigAtRead, isBigScript, openPaths, scriptWorkerStep, slotOf, staleModels, updateSlot, type EditorSlots } from "../src/renderer/src/editorSlots"

describe("editor slots per project", () => {
    it("starts every project with nothing open", () => {
        expect(slotOf({}, "a")).toEqual({ files: [], activePath: null })
    })

    it("keeps one project's open files out of another's", () => {
        let slots: EditorSlots<string> = {}
        slots = updateSlot(slots, "a", (s) => ({ files: [...s.files, "A/x.ts"], activePath: "A/x.ts" }))
        slots = updateSlot(slots, "b", (s) => ({ ...s, files: [...s.files, "B/y.ts"] }))
        expect(slotOf(slots, "a").files).toEqual(["A/x.ts"])
        expect(slotOf(slots, "b")).toEqual({ files: ["B/y.ts"], activePath: null })
    })
})

describe("openPaths / staleModels", () => {
    const f = (path: string) => ({ path, name: path, dirty: false })
    it("collects open paths across every project, deduped and sorted", () => {
        const slots = {
            a: { files: [f("b.ts"), f("a.ts")], activePath: "a.ts" },
            b: { files: [f("a.ts"), f("c.ts")], activePath: null }
        }
        expect(openPaths(slots)).toEqual(["a.ts", "b.ts", "c.ts"])
    })
    it("disposes only models whose file is closed everywhere", () => {
        const uri = (p: string) => "file:///" + p
        const models = [{ uri: uri("a.ts") }, { uri: uri("gone.ts") }, { uri: uri("shown.ts") }]
        expect(staleModels(models, ["a.ts"], uri, uri("shown.ts"))).toEqual([{ uri: uri("gone.ts") }])
    })
    it("with nothing open and no editor, every model goes", () => {
        expect(staleModels([{ uri: "x" }], [], (p) => p, null)).toEqual([{ uri: "x" }])
    })
})

describe("isBigScript", () => {
    it("is only a large TS/JS file", () => {
        expect(isBigScript("a.ts", 500_000)).toBe(true)
        expect(isBigScript("a.mjs", 500_000)).toBe(true)
        expect(isBigScript("a.tsx", 1000)).toBe(false)
        expect(isBigScript("a.log", 2_000_000)).toBe(false)
    })

    it("also takes large CSS, SCSS, LESS and JSON off their workers, not small ones", () => {
        expect(isBigScript("style.css", 1_900_000)).toBe(true)
        expect(isBigScript("a.scss", 1_900_000)).toBe(true)
        expect(isBigScript("a.less", 500_000)).toBe(true)
        expect(isBigScript("Data.JSON", 500_000)).toBe(true)
        expect(isBigScript("style.css", 400_000)).toBe(false)
        expect(isBigScript("a.json", 1000)).toBe(false)
        expect(isBigScript("a.jsonc", 1_900_000)).toBe(false)
    })
})

describe("bigAtRead", () => {
    // Decided from the text as read; EditorPanel keeps the answer on the tab,
    // so a buffer typed past 400 KB keeps its language.
    it("follows the size of the text that was read", () => {
        expect(bigAtRead("a.css", false, 399_000)).toBe(false)
        expect(bigAtRead("a.css", false, 401_000)).toBe(true)
        expect(bigAtRead("a.ts", false, 401_000)).toBe(true)
    })
    it("is never true for an image", () => {
        expect(bigAtRead("a.svg", true, 2_000_000)).toBe(false)
    })
})

describe("scriptWorkerStep", () => {
    it("stops the worker only on the step to no TS/JS model", () => {
        expect(scriptWorkerStep(true, ["markdown"])).toEqual({ live: false, stop: true })
        expect(scriptWorkerStep(true, [])).toEqual({ live: false, stop: true })
    })

    it("does not stop again while nothing changed, nor while a script is open", () => {
        expect(scriptWorkerStep(false, ["markdown"])).toEqual({ live: false, stop: false })
        expect(scriptWorkerStep(false, [])).toEqual({ live: false, stop: false })
        expect(scriptWorkerStep(true, ["typescript"])).toEqual({ live: true, stop: false })
        expect(scriptWorkerStep(false, ["javascript", "json"])).toEqual({ live: true, stop: false })
    })

    it("ignores the colour-only big-script ids, which never reach the worker", () => {
        expect(scriptWorkerStep(true, ["typescript-large", "javascript-large"])).toEqual({ live: false, stop: true })
    })
})
