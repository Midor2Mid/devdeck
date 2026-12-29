import { describe, it, expect, vi } from "vitest"

// electron-updater loads on first use (perf-2026-12-31.md), once, however many
// callers race the import - two wire() calls would double every update:status.
let ons = 0
let downloads = 0
const fake = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    on: (): void => {
        ons++
    },
    downloadUpdate: async (): Promise<void> => {
        downloads++
    },
    checkForUpdates: async (): Promise<void> => undefined,
    quitAndInstall: (): void => undefined
}
// Like the real package: autoUpdater reachable only through `default`.
vi.mock("electron-updater", () => ({ default: { autoUpdater: fake } }))
vi.mock("electron", () => ({ app: { isPackaged: true } }))

const updater = await import("../src/main/updater")

describe("the lazy updater", () => {
    it("loads and wires once when two first calls race", async () => {
        updater.initUpdater(() => null)
        const [a, b] = await Promise.all([updater.download(), updater.download()])
        expect(a).toEqual({ ok: true })
        expect(b).toEqual({ ok: true })
        expect(downloads).toBe(2)
        // six listeners, wired a single time
        expect(ons).toBe(6)
        expect(fake.autoDownload).toBe(false)
        await updater.check()
        expect(ons).toBe(6)
    })
})
