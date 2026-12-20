import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { stubApi, clearApi } from "./helpers/stubApi"
import {
    modelWords,
    modelTipLine,
    readsModel,
    refreshObservedModel,
    forgetObservedModel,
    useObservedModels,
    __resetObservedModelsForTest
} from "../src/renderer/src/observedModels"
import type { ObservedModel } from "../src/shared/observedModel"

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const OPUS: ObservedModel = { model: "claude-opus-4-8", spawnedAt: 1 }

describe("modelWords / modelTipLine", () => {
    it("print only a reported model on the tile", () => {
        expect(modelWords(OPUS)).toBe("opus-4-8")
        expect(modelWords({ model: null, spawnedAt: 1 })).toBe("")
        expect(modelWords(undefined)).toBe("")
    })
    it("give every state its own tooltip line", () => {
        expect(modelTipLine(undefined)).toBe("")
        expect(modelTipLine(OPUS)).toBe("model · opus-4-8")
        expect(modelTipLine({ model: null, spawnedAt: 1 })).toBe("model not reported yet")
        expect(modelTipLine({ model: null, spawnedAt: 1, unbound: "pending" })).toBe("model not reported yet")
        const off = modelTipLine({ model: null, spawnedAt: 1, unbound: "signals-off" })
        expect(off).toContain("not visible")
        expect(off).not.toContain("yet")
    })
})

describe("refreshObservedModel", () => {
    let calls: Array<[string, string | undefined]> = []
    let answer: () => Promise<ObservedModel> = async () => OPUS
    beforeEach(() => {
        __resetObservedModelsForTest()
        calls = []
        answer = async () => OPUS
        stubApi({ agentSessions: { model: (t: string, r?: string) => (calls.push([t, r]), answer()) } })
    })
    afterEach(clearApi)

    it("stores what main reported and passes the resume hint", async () => {
        refreshObservedModel("t1", "sid-1", 0)
        await flush()
        expect(useObservedModels.getState().byTerm.t1).toEqual(OPUS)
        expect(calls[0]).toEqual(["t1", "sid-1"])
    })

    it("asks at most once per gap, so a key and a tile share one read", async () => {
        refreshObservedModel("t1", undefined, 0)
        refreshObservedModel("t1", undefined, 1000)
        await flush()
        refreshObservedModel("t1", undefined, 2000)
        expect(calls).toHaveLength(1)
        refreshObservedModel("t1", undefined, 6000)
        expect(calls).toHaveLength(2)
    })

    it("keeps the last answer when the IPC fails", async () => {
        refreshObservedModel("t1", undefined, 0)
        await flush()
        answer = async () => {
            throw new Error("ipc")
        }
        refreshObservedModel("t1", undefined, 10_000)
        await flush()
        expect(useObservedModels.getState().byTerm.t1).toEqual(OPUS)
    })

    it("a respawn drops the old answer and lets the new run ask at once", async () => {
        refreshObservedModel("t1", undefined, 0)
        await flush()
        forgetObservedModel("t1")
        expect(useObservedModels.getState().byTerm.t1).toBeUndefined()
        refreshObservedModel("t1", undefined, 1000)
        expect(calls).toHaveLength(2)
    })

    it("an answer in flight across a respawn is dropped", async () => {
        refreshObservedModel("t1", undefined, 0)
        forgetObservedModel("t1")
        await flush()
        expect(useObservedModels.getState().byTerm.t1).toBeUndefined()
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
