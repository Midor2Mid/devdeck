import { describe, it, expect } from "vitest"
import {
    DEFAULT_MODELS,
    MAX_MODELS,
    normalizeModels,
    modelsOnLoad,
    launchModelOptions,
    spawnModel,
    restoreTermModels
} from "../src/renderer/src/models"
import { RECOMMENDED_COMMANDS, missingRecommended } from "../src/renderer/src/settings"

describe("normalizeModels", () => {
    it("trims, drops invalid and duplicate ids, keeps order", () => {
        expect(normalizeModels([" opus ", "opus", "bad id", 7, "", "claude-opus-4-8"])).toEqual([
            "opus",
            "claude-opus-4-8"
        ])
    })
    it("caps the list", () => {
        const many = Array.from({ length: 30 }, (_, i) => `m${i}`)
        expect(normalizeModels(many)).toHaveLength(MAX_MODELS)
    })
    it("is empty for anything that is not an array", () => {
        expect(normalizeModels("opus")).toEqual([])
        expect(normalizeModels(undefined)).toEqual([])
    })
})

describe("modelsOnLoad", () => {
    it("seeds a pre-list settings file with the defaults plus its presets' models", () => {
        const presets = [{ model: "" }, { model: "claude-opus-4-8" }, { model: undefined }]
        expect(modelsOnLoad(undefined, presets)).toEqual([...DEFAULT_MODELS, "claude-opus-4-8"])
    })
    it("survives a hand-edited file instead of aborting the load", () => {
        expect(modelsOnLoad(undefined, [{ model: 5 }, null, { model: "haiku" }])).toEqual([...DEFAULT_MODELS, "haiku"])
        expect(modelsOnLoad(undefined, "not an array")).toEqual(DEFAULT_MODELS)
    })
    it("keeps a saved list as the user left it, even an empty one", () => {
        expect(modelsOnLoad([], [{ model: "claude-opus-4-8" }])).toEqual([])
        expect(modelsOnLoad(["haiku"], [{ model: "claude-opus-4-8" }])).toEqual(["haiku"])
    })
})

describe("launchModelOptions", () => {
    it("offers 'not set by DevDeck' first, then the list - never claiming the CLI decides", () => {
        const opts = launchModelOptions("", ["opus", "sonnet"])
        expect(opts.map((o) => o.value)).toEqual(["", "opus", "sonnet"])
        expect(opts[0].label).toBe("Not set by DevDeck")
    })
    it("keeps the preset's own default selectable when the list dropped it", () => {
        const opts = launchModelOptions("claude-opus-4-8", ["sonnet"])
        expect(opts.map((o) => o.value)).toEqual(["", "sonnet", "claude-opus-4-8"])
        expect(opts[2].label).toContain("default")
    })
})

describe("spawnModel", () => {
    it("uses the preset's default when nothing was chosen at launch", () => {
        expect(spawnModel("claude-opus-4-8", undefined)).toBe("claude-opus-4-8")
        expect(spawnModel(undefined, undefined)).toBe("")
    })
    it("a launch choice wins, including an explicit CLI default", () => {
        expect(spawnModel("claude-opus-4-8", "sonnet")).toBe("sonnet")
        expect(spawnModel("claude-opus-4-8", "")).toBe("")
    })
    it("ignores a stored choice that is not a model id", () => {
        expect(spawnModel("opus", "x; rm -rf /")).toBe("opus")
    })
})

describe("retired claude-opus starter", () => {
    it("is not in the starter set a fresh install gets", () => {
        expect(RECOMMENDED_COMMANDS.some((a) => a.id === "claude-opus")).toBe(false)
    })
    it("is not offered back to an install that lacks it", () => {
        expect(missingRecommended([]).some((a) => a.id === "claude-opus")).toBe(false)
    })
})

describe("restoreTermModels", () => {
    it("keeps model ids and explicit CLI-default choices, drops the rest", () => {
        expect(restoreTermModels({ a: "sonnet", b: "", c: 5, d: "no spaces allowed" })).toEqual({ a: "sonnet", b: "" })
    })
    it("is empty for a missing or malformed slice", () => {
        expect(restoreTermModels(undefined)).toEqual({})
        expect(restoreTermModels(["sonnet"])).toEqual({})
    })
})
