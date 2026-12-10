import { describe, it, expect } from "vitest"
import { useStore } from "../src/renderer/src/store"

// The Live board (termLayout "overview") is Mission's live mode. Leaving it must
// give Terminal back the layout the user had, not strand it on the board.
describe("Live board", () => {
    it("opens over Terminal and closes back to Mission with the layout restored", () => {
        useStore.setState({ view: "mission", termLayout: "grid" })
        useStore.getState().openLiveBoard()
        expect(useStore.getState().view).toBe("terminal")
        expect(useStore.getState().termLayout).toBe("overview")

        useStore.getState().closeLiveBoard()
        expect(useStore.getState().view).toBe("mission")
        expect(useStore.getState().termLayout).toBe("grid")
    })

    it("does not remember the board itself as the layout to return to", () => {
        useStore.setState({ view: "mission", termLayout: "tabs" })
        useStore.getState().openLiveBoard()
        useStore.getState().openLiveBoard()
        useStore.getState().closeLiveBoard()
        expect(useStore.getState().termLayout).toBe("tabs")
    })
})

describe("leaving the Live board by any view change", () => {
    it("restores Terminal's layout when the Terminal key is pressed on the board", () => {
        useStore.setState({ view: "mission", termLayout: "grid" })
        useStore.getState().openLiveBoard()
        useStore.getState().setView("terminal")
        expect(useStore.getState().view).toBe("terminal")
        expect(useStore.getState().termLayout).toBe("grid")
    })
})
