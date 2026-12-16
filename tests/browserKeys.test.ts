import { describe, it, expect } from "vitest"
import { matchBrowserKey, type KeyInput } from "../src/main/browserKeys"

const k = (key: string, mods: Partial<KeyInput> = {}): KeyInput => ({
    type: "keyDown",
    key,
    control: false,
    shift: false,
    alt: false,
    meta: false,
    ...mods
})

describe("matchBrowserKey", () => {
    it("Ctrl+L focuses the address bar", () => {
        expect(matchBrowserKey(k("l", { control: true }))).toBe("focus-address")
        expect(matchBrowserKey(k("L", { control: true }))).toBe("focus-address")
    })
    it("Ctrl+Shift+R hard-reloads", () => {
        expect(matchBrowserKey(k("R", { control: true, shift: true }))).toBe("hard-reload")
        expect(matchBrowserKey(k("r", { control: true, shift: true }))).toBe("hard-reload")
    })
    it("leaves every other key alone", () => {
        expect(matchBrowserKey(k("l"))).toBeNull()
        expect(matchBrowserKey(k("l", { control: true, shift: true }))).toBeNull()
        expect(matchBrowserKey(k("l", { control: true, alt: true }))).toBeNull()
        expect(matchBrowserKey(k("l", { control: true, meta: true }))).toBeNull()
        expect(matchBrowserKey(k("r", { control: true }))).toBeNull()
        expect(matchBrowserKey(k("R", { control: true, shift: true, alt: true }))).toBeNull()
        expect(matchBrowserKey(k("t", { control: true }))).toBeNull()
        expect(matchBrowserKey(k("l", { control: true, type: "keyUp" }))).toBeNull()
        expect(matchBrowserKey(k("l", { control: true, type: "char" }))).toBeNull()
    })
})
