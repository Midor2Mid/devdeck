import { describe, it, expect, afterEach } from "vitest"
import { useSettings } from "../src/renderer/src/settings"

/**
 * Restored and auto-resumed Claude panes spawn right after settings load, and
 * main checks whether the hook listener is up at spawn. Behind the edit
 * debounce, the listener started 300 ms late and those panes ran without
 * hooks - so load must start it before it returns.
 */
describe("loading settings starts the local listener at once", () => {
    const starts: unknown[] = []

    function stubEnv(raw: unknown): void {
        const g = globalThis as unknown as { window: unknown; document: unknown }
        g.document = { documentElement: { style: { setProperty: (): void => undefined, removeProperty: (): void => undefined }, dataset: {} } }
        g.window = {
            matchMedia: () => ({ matches: true, addEventListener: () => undefined }),
            api: {
                settings: { load: async (): Promise<unknown> => raw, save: (): void => undefined },
                server: { stop: async (): Promise<void> => undefined, start: async () => ({ ok: true }) },
                mcpsrv: {
                    start: async (opts: unknown): Promise<void> => {
                        starts.push(opts)
                    },
                    stop: async (): Promise<void> => undefined
                },
                triggers: { apply: (): void => undefined },
                netproxy: { apply: (): void => undefined },
                theme: {
                    osDark: async (): Promise<boolean> => true,
                    setTitleBar: (): void => undefined,
                    onOsScheme: () => () => undefined
                }
            }
        }
    }

    afterEach(() => {
        const g = globalThis as unknown as { window?: unknown; document?: unknown }
        delete g.window
        delete g.document
    })

    it("has called start by the time load resolves, with no timer run", async () => {
        stubEnv({ mcpServer: { enabled: true, port: 47615, token: "t0k3n" } })
        await useSettings.getState().load()
        expect(starts).toEqual([{ port: 47615, token: "t0k3n" }])
    })
})
