import { describe, it, expect, beforeEach, vi } from "vitest"
import {
    closeLayer,
    isTopLayer,
    layerBelow,
    layerCount,
    layersAbove,
    modalOpen,
    onLayersChange,
    openLayer,
    resetLayers
} from "../src/renderer/src/overlayStack"

describe("overlayStack", () => {
    beforeEach(() => resetLayers())

    it("tells a modal layer from a popover", () => {
        const el = (modal: boolean): Element =>
            ({ getAttribute: (n: string) => (n === "aria-modal" && modal ? "true" : null) }) as unknown as Element
        expect(modalOpen()).toBe(false)
        const pop = openLayer(() => el(false))
        expect(modalOpen()).toBe(false)
        const dlg = openLayer(() => el(true))
        expect(modalOpen()).toBe(true)
        closeLayer(dlg)
        expect(modalOpen()).toBe(false)
        closeLayer(pop)
        // A layer whose element has not mounted yet is not a modal.
        openLayer()
        expect(modalOpen()).toBe(false)
    })

    it("counts the layers opened over one, which is how a menu knows a window covered it", () => {
        const menu = openLayer()
        expect(layersAbove(menu)).toBe(0)
        const palette = openLayer()
        expect(layersAbove(menu)).toBe(1)
        expect(layersAbove(palette)).toBe(0)
        closeLayer(palette)
        expect(layersAbove(menu)).toBe(0)
        // A layer that is gone has nothing above it.
        closeLayer(menu)
        expect(layersAbove(menu)).toBe(0)
    })

    it("tells a listener when a window opens over a menu", () => {
        const menu = openLayer()
        const seen: number[] = []
        onLayersChange(() => seen.push(layersAbove(menu)))
        openLayer()
        expect(seen).toEqual([1])
    })

    it("only the newest layer is top", () => {
        const a = openLayer()
        const b = openLayer()
        expect(isTopLayer(a)).toBe(false)
        expect(isTopLayer(b)).toBe(true)
        closeLayer(b)
        expect(isTopLayer(a)).toBe(true)
    })

    it("closing an inner layer out of order keeps the order of the rest", () => {
        const a = openLayer()
        const b = openLayer()
        const c = openLayer()
        closeLayer(b)
        expect(layerCount()).toBe(2)
        expect(isTopLayer(c)).toBe(true)
        closeLayer(c)
        expect(isTopLayer(a)).toBe(true)
    })

    it("names the element of the layer below", () => {
        const el = { id: "changes" } as unknown as Element
        const a = openLayer(() => el)
        const b = openLayer()
        expect(layerBelow(b)).toBe(el)
        expect(layerBelow(a)).toBeNull()
    })

    it("notifies on open and close, not on a repeated close", () => {
        const fn = vi.fn()
        const off = onLayersChange(fn)
        const a = openLayer()
        closeLayer(a)
        closeLayer(a)
        expect(fn).toHaveBeenCalledTimes(2)
        off()
        openLayer()
        expect(fn).toHaveBeenCalledTimes(2)
    })

    it("nothing is top with no layers", () => {
        expect(isTopLayer(1)).toBe(false)
    })
})
