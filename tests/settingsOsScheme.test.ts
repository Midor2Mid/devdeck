import { describe, it, expect, afterEach } from "vitest"
import { useSettings } from "../src/renderer/src/settings"

/**
 * Match system after the title bar started following the theme.
 *
 * Main now sets `nativeTheme.themeSource`, and from then on
 * `prefers-color-scheme` reports that choice back - so the renderer must take
 * the OS scheme from main's bridge, and tell main which way the title bar goes.
 * The media query here deliberately LIES (always dark): a store that still read
 * it would never land on Washi.
 */
describe("Match system reads the OS scheme from main", () => {
    let push: ((dark: boolean) => void) | null = null
    const titleBar: [string, boolean][] = []

    function stubEnv(raw: unknown, osDark: boolean): void {
        const g = globalThis as unknown as { window: unknown; document: unknown }
        g.document = { documentElement: { style: { setProperty: (): void => undefined, removeProperty: (): void => undefined }, dataset: {} } }
        g.window = {
            matchMedia: () => ({ matches: true, addEventListener: () => undefined }),
            api: {
                settings: { load: async (): Promise<unknown> => raw, save: (): void => undefined },
                server: { stop: async (): Promise<void> => undefined, start: async () => ({ ok: true }) },
                mcpsrv: { start: async (): Promise<void> => undefined, stop: async (): Promise<void> => undefined },
                triggers: { apply: (): void => undefined },
                netproxy: { apply: (): void => undefined },
                theme: {
                    osDark: async (): Promise<boolean> => osDark,
                    setTitleBar: (mode: string, followOs: boolean): void => {
                        titleBar.push([mode, followOs])
                    },
                    onOsScheme: (cb: (d: boolean) => void) => {
                        push = cb
                        return () => undefined
                    }
                }
            }
        }
    }

    afterEach(() => {
        const g = globalThis as unknown as { window?: unknown; document?: unknown }
        delete g.window
        delete g.document
    })

    it("paints Washi with a light title bar when main says the OS is light, and flips on a push", async () => {
        stubEnv({ appearance: { theme: "slate", matchSystem: true, darkTheme: "slate" } }, false)
        await useSettings.getState().load()
        expect(useSettings.getState().appearance.theme).toBe("washi")
        expect(titleBar.at(-1)).toEqual(["light", true])

        expect(push).not.toBeNull()
        push!(true)
        expect(useSettings.getState().appearance.theme).toBe("slate")
        expect(titleBar.at(-1)).toEqual(["dark", true])
    })

    it("turning Match system off stops the OS watch and keeps the title bar on the theme", () => {
        stubEnv({}, true)
        useSettings.getState().setAppearance({ matchSystem: false, theme: "washi" })
        expect(titleBar.at(-1)).toEqual(["light", false])
        useSettings.getState().setAppearance({ theme: "sumi" })
        expect(titleBar.at(-1)).toEqual(["dark", false])
    })
})
