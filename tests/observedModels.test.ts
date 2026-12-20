import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { stubApi, clearApi } from "./helpers/stubApi"
import {
    modelWords,
    modelTipLine,
    readsModel,
    refreshObservedModel,
    useObservedModels,
    __resetObservedModelsForTest
} from "../src/renderer/src/observedModels"

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe("modelWords", () => {
    it("renders the three states three ways", () => {
        expect(modelWords(undefined)).toBe("")
        expect(modelWords(null)).toBe("model not reported yet")
        expect(modelWords("claude-opus-4-8")).toBe("opus-4-8")
    })
    it("labels a reported model in a tooltip line, and only a reported one", () => {
        expect(modelTipLine("claude-opus-4-8")).toBe("model · opus-4-8")
        expect(modelTipLine(null)).toBe("model not reported yet")
        expect(modelTipLine(undefined)).toBe("")
    })
})

describe("refreshObservedModel", () => {
    let calls = 0
    let answer: () => Promise<string | null> = async () => "claude-opus-4-8"
    beforeEach(() => {
        __resetObservedModelsForTest()
        calls = 0
        answer = async () => "claude-opus-4-8"
        stubApi({ agentSessions: { model: () => (calls++, answer()) } })
    })
    afterEach(clearApi)

    it("stores what main reported", async () => {
        refreshObservedModel("t1", 0)
        await flush()
        expect(useObservedModels.getState().byTerm.t1).toBe("claude-opus-4-8")
    })

    it("stores null as null - asked and nothing reported", async () => {
        answer = async () => null
        refreshObservedModel("t1", 0)
        await flush()
        expect(useObservedModels.getState().byTerm).toHaveProperty("t1", null)
    })

    it("asks at most once per gap, so a key and a tile share one read", async () => {
        refreshObservedModel("t1", 0)
        refreshObservedModel("t1", 1000)
        await flush()
        refreshObservedModel("t1", 2000)
        expect(calls).toBe(1)
        refreshObservedModel("t1", 6000)
        expect(calls).toBe(2)
    })

    it("keeps the last answer when the IPC fails, rather than claiming nothing was reported", async () => {
        refreshObservedModel("t1", 0)
        await flush()
        answer = async () => {
            throw new Error("ipc")
        }
        refreshObservedModel("t1", 10_000)
        await flush()
        expect(useObservedModels.getState().byTerm.t1).toBe("claude-opus-4-8")
    })
})

describe("readsModel", () => {
    const agents = [
        { id: "claude", command: "claude" },
        { id: "mine", command: "claude --dangerously-skip-permissions" },
        { id: "codex", command: "codex" }
    ]
    it("is true for any preset whose program is claude, renamed or flagged", () => {
        expect(readsModel(agents, "claude")).toBe(true)
        expect(readsModel(agents, "mine")).toBe(true)
    })
    it("is false for another CLI, a shell, or a deleted preset", () => {
        expect(readsModel(agents, "codex")).toBe(false)
        expect(readsModel(agents, "__shell__")).toBe(false)
        expect(readsModel(agents, "gone")).toBe(false)
    })
})
