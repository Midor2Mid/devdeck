import { describe, it, expect, beforeAll, vi } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { leaf } from "../src/renderer/src/layout"
import { PROMPT_SETTLE_MS, TRUST_HOLD_MS } from "../src/renderer/src/promptGate"
import { stubApi } from "./helpers/stubApi"

const TERM = "t-trust"
let ptyData: (e: { id: string; data: string; replay?: boolean }) => void = () => undefined
let ptyExit: (e: { id: string; exitCode: number }) => void = () => undefined
let inputs: { id: string; data: string }[] = []

const DIALOG = "\x1b[2J\x1b[1mDo you trust the files in this folder?\x1b[0m\r\n 1. Yes, proceed\r\n 2. No, exit"
const BANNER = "\x1b[1mClaude Code\x1b[0m\r\n> "

function install(): void {
    stubApi({
        pty: {
            onData: (fn: typeof ptyData) => {
                ptyData = fn
                return (): void => undefined
            },
            onExit: (fn: typeof ptyExit) => {
                ptyExit = fn
                return (): void => undefined
            },
            kill: (): void => undefined,
            input: (id: string, data: string): void => {
                inputs.push({ id, data })
            },
            buffer: async () => ({ buffer: "", exitCode: undefined })
        },
        notify: {
            state: async () => ({ supported: true, error: null }),
            attention: async () => ({ supported: true, error: null }),
            onActivate: () => (): void => undefined
        },
        attention: { onDeclared: () => (): void => undefined },
        triggers: { onFired: () => (): void => undefined },
        projects: { list: async () => ({ projects: [], activeId: null }) },
        workspace: { load: async () => ({ ok: false, reason: "missing" }), save: (): void => undefined },
        settings: { save: (): void => undefined },
        ledger: { append: (): void => undefined, read: async () => [] },
        git: { changes: async () => [] }
    } as never)
}

function seed(): void {
    useStore.setState({
        activeId: "p1",
        projects: [{ id: "p1", name: "P1", path: "/repo", addedAt: Date.now() }],
        termAgents: { [TERM]: "claude" },
        tabsByProject: { p1: [{ id: "tab1", name: "claude 1", root: leaf(TERM) }] },
        activeTabByProject: { p1: "tab1" },
        activity: []
    })
    inputs = []
}

/** startReview spawns a fresh session and prompts it; find that session. */
async function start(lens: string): Promise<{ done: Promise<unknown>; term: string }> {
    const done = useStore.getState().startReview([lens as never])
    await vi.advanceTimersByTimeAsync(50)
    const term = Object.keys(useStore.getState().termAgents).find((id) => id !== TERM) as string
    return { done, term }
}
const sent = (re: RegExp): number => inputs.filter((i) => re.test(i.data)).length
const acts = (re: RegExp): number => useStore.getState().activity.filter((a) => re.test(a.label)).length

describe("promptWhenReady and the trust dialog", () => {
    beforeAll(async () => {
        install()
        await useStore.getState().init()
    })

    it("holds at a trust dialog and sends once after it is answered", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done, term } = await start("correctness")
            ptyData({ id: term, data: DIALOG })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
            expect(sent(/correctness/i)).toBe(0)
            expect(acts(/trust this folder/)).toBe(1)
            await vi.advanceTimersByTimeAsync(5000)
            expect(sent(/correctness/i)).toBe(0)
            ptyData({ id: term, data: "\x1b[2J" + BANNER })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
            await done
            expect(sent(/correctness/i)).toBe(1)
            expect(acts(/trust this folder/)).toBe(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it("sends a normal banner once, only after it settles", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done, term } = await start("security")
            ptyData({ id: term, data: BANNER })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS - 100)
            expect(sent(/security/i)).toBe(0)
            await vi.advanceTimersByTimeAsync(200)
            await done
            expect(sent(/security/i)).toBe(1)
            expect(acts(/trust|printed nothing/)).toBe(0)
        } finally {
            vi.useRealTimers()
        }
    })

    it("gives up after the hold when the folder is never trusted", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done, term } = await start("correctness")
            ptyData({ id: term, data: DIALOG })
            await vi.advanceTimersByTimeAsync(TRUST_HOLD_MS + 5000)
            await done
            expect(sent(/correctness/i)).toBe(0)
            expect(acts(/never trusted/)).toBe(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it("does not count replayed output", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done, term } = await start("correctness")
            // A replayed trust dialog is a transcript, not the CLI asking now.
            ptyData({ id: term, data: DIALOG, replay: true })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
            expect(sent(/correctness/i)).toBe(0)
            expect(acts(/trust this folder/)).toBe(0)
            // ...and replay alone is not readiness either: the silent deadline still rules.
            await vi.advanceTimersByTimeAsync(3000)
            await done
            expect(sent(/correctness/i)).toBe(1)
            expect(acts(/printed nothing/)).toBe(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it("still sends past the deadline for a CLI that prints nothing", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done } = await start("correctness")
            await vi.advanceTimersByTimeAsync(3200)
            await done
            expect(sent(/correctness/i)).toBe(1)
            expect(acts(/printed nothing/)).toBe(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it("frees the dead session's tail, so output after an exit is judged on its own", async () => {
        vi.useFakeTimers()
        try {
            seed()
            const { done, term } = await start("correctness")
            ptyData({ id: term, data: DIALOG })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
            expect(sent(/correctness/i)).toBe(0)
            // The process dies and the pane respawns in place; its first output is
            // shorter than the dialog the freed tail held.
            ptyExit({ id: term, exitCode: 1 })
            ptyData({ id: term, data: "> " })
            await vi.advanceTimersByTimeAsync(PROMPT_SETTLE_MS + 100)
            await done
            expect(sent(/correctness/i)).toBe(1)
        } finally {
            vi.useRealTimers()
        }
    })
})
