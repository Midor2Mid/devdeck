import { describe, it, expect, vi, beforeEach } from "vitest"
import { createKeeper, type KeeperDeps } from "../src/renderer/src/scrollbackKeeper"
import { RESTORED_HEADING, RESTORE_UNREADABLE_LINE, SESSION_RULE, CAPTURE_QUIET_MS, CAPTURE_MAX_WAIT_MS } from "../src/shared/scrollback"
import type { ScrollbackRead } from "../src/shared/scrollback"

const SHELL_ID = "shell-1"
const AGENT_ID = "agent-1"

function setup(over: Partial<KeeperDeps> = {}) {
    let now = 0
    let enabled = true
    const saved = new Map<string, string>()
    const files = new Map<string, ScrollbackRead>()
    const api = {
        source: vi.fn(async (id: string) => (id === SHELL_ID ? { buffer: `raw:${id}`, cols: 80, rows: 24 } : null)),
        save: vi.fn(async (id: string, text: string) => {
            saved.set(id, text)
            return true
        }),
        read: vi.fn(async (id: string): Promise<ScrollbackRead> => files.get(id) ?? { kind: "none" }),
        prune: vi.fn(async () => 0),
        clear: vi.fn(async () => {
            saved.clear()
            return 0
        })
    }
    const serialize = vi.fn(async (buffer: string) => `${buffer}\x1b]52;c;AA\x07\x1b[?2004h\r\nPS>`)
    const keeper = createKeeper({
        serialize,
        api,
        isShell: (id) => id !== AGENT_ID,
        enabled: () => enabled,
        now: () => now,
        ...over
    })
    return {
        keeper,
        api,
        serialize,
        saved,
        files,
        at: (t: number) => (now = t),
        setEnabled: (v: boolean) => (enabled = v)
    }
}

describe("scrollback keeper: capture", () => {
    let t: ReturnType<typeof setup>
    beforeEach(() => {
        t = setup()
    })

    it("snapshots a shell pane once its output has been quiet", async () => {
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_QUIET_MS - 1)
        await t.keeper.tick()
        expect(t.api.save).not.toHaveBeenCalled()
        t.at(CAPTURE_QUIET_MS)
        await t.keeper.tick()
        // Sanitised on the way out: the clipboard write and the mode are gone.
        expect(t.saved.get(SHELL_ID)).toBe("raw:shell-1\r\nPS>")
        expect(t.keeper.dirtyIds()).toEqual([])
    })

    it("does not wait forever on a pane that never stops printing", async () => {
        for (let ms = 0; ms <= CAPTURE_MAX_WAIT_MS; ms += 500) {
            t.at(ms)
            t.keeper.noteData(SHELL_ID, false)
        }
        await t.keeper.tick()
        expect(t.api.save).toHaveBeenCalledTimes(1)
    })

    it("never snapshots an agent pane", async () => {
        t.keeper.noteData(AGENT_ID, false)
        t.at(CAPTURE_MAX_WAIT_MS)
        await t.keeper.tick()
        expect(t.api.source).not.toHaveBeenCalled()
        expect(t.api.save).not.toHaveBeenCalled()
    })

    it("ignores a replayed transcript - it is not new output", async () => {
        t.keeper.noteData(SHELL_ID, true)
        expect(t.keeper.dirtyIds()).toEqual([])
    })

    it("saves nothing when main has no live shell to read from", async () => {
        t.keeper.noteData("closed-pane", false)
        t.at(CAPTURE_MAX_WAIT_MS)
        await t.keeper.tick()
        expect(t.api.source).toHaveBeenCalledWith("closed-pane")
        expect(t.api.save).not.toHaveBeenCalled()
    })

    it("does nothing at all while the setting is off", async () => {
        t.setEnabled(false)
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_MAX_WAIT_MS)
        await t.keeper.tick()
        expect(t.api.source).not.toHaveBeenCalled()
    })

    it("drops a capture that finishes after the setting was turned off", async () => {
        let release: (s: string) => void = () => undefined
        t = setup({ serialize: () => new Promise<string>((r) => (release = r)) })
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_MAX_WAIT_MS)
        const ticking = t.keeper.tick()
        await Promise.resolve()
        await Promise.resolve()
        t.setEnabled(false)
        await t.keeper.disable()
        release("late output")
        await ticking
        expect(t.api.save).not.toHaveBeenCalled()
        expect(t.api.clear).toHaveBeenCalled()
    })

    it("a failing serializer does not stop later captures", async () => {
        const serialize = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue("ok")
        t = setup({ serialize })
        const err = vi.spyOn(console, "error").mockImplementation(() => undefined)
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_QUIET_MS)
        await t.keeper.tick()
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_QUIET_MS * 3)
        await t.keeper.tick()
        expect(t.saved.get(SHELL_ID)).toBe("ok")
        err.mockRestore()
    })
})

describe("scrollback keeper: restore", () => {
    it("frames saved text and asks main once per pane per run", async () => {
        const t = setup()
        t.files.set(SHELL_ID, { kind: "text", text: "boom" })
        const a = await t.keeper.restoreFor(SHELL_ID)
        const b = await t.keeper.restoreFor(SHELL_ID) // remount: same block, no second read
        expect(a).toContain(RESTORED_HEADING)
        expect(a).toContain("boom")
        expect(b).toBe(a)
        expect(t.api.read).toHaveBeenCalledTimes(1)
    })

    it("a double mount in flight shares one read", async () => {
        const t = setup()
        t.files.set(SHELL_ID, { kind: "text", text: "boom" })
        const [a, b] = await Promise.all([t.keeper.restoreFor(SHELL_ID), t.keeper.restoreFor(SHELL_ID)])
        expect(a).toBe(b)
        expect(t.api.read).toHaveBeenCalledTimes(1)
    })

    it("renders nothing, the unreadable line, or the block - three states", async () => {
        const t = setup()
        t.files.set("b", { kind: "unreadable" })
        t.files.set("c", { kind: "text", text: "x" })
        expect(await t.keeper.restoreFor("a")).toBe("")
        expect(await t.keeper.restoreFor("b")).toBe(RESTORE_UNREADABLE_LINE)
        expect(await t.keeper.restoreFor("c")).toContain(RESTORED_HEADING)
    })

    it("never restores into an agent pane", async () => {
        const t = setup()
        t.files.set(AGENT_ID, { kind: "text", text: "x" })
        expect(await t.keeper.restoreFor(AGENT_ID)).toBe("")
        expect(t.api.read).not.toHaveBeenCalled()
    })

    it("restores nothing while off, and forgets cached blocks when turned off", async () => {
        const t = setup()
        t.files.set(SHELL_ID, { kind: "text", text: "x" })
        expect(await t.keeper.restoreFor(SHELL_ID)).toContain("x")
        t.setEnabled(false)
        await t.keeper.disable()
        expect(await t.keeper.restoreFor(SHELL_ID)).toBe("")
    })

    it("carries what it restored into the pane's next snapshot", async () => {
        const t = setup()
        t.files.set(SHELL_ID, { kind: "text", text: "ERROR yesterday\r\nPS>" })
        await t.keeper.restoreFor(SHELL_ID)
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_MAX_WAIT_MS)
        await t.keeper.tick()
        const saved = t.saved.get(SHELL_ID) ?? ""
        expect(saved.startsWith("ERROR yesterday")).toBe(true)
        expect(saved).toContain(SESSION_RULE)
        expect(saved.endsWith("raw:shell-1\r\nPS>")).toBe(true)
    })

    it("does not stack a rule for a restored run that only printed its prompt", async () => {
        const t = setup({ serialize: async () => "PS C:\\>" })
        t.files.set(SHELL_ID, { kind: "text", text: "ERROR yesterday\r\nPS>" })
        await t.keeper.restoreFor(SHELL_ID)
        t.keeper.noteData(SHELL_ID, false)
        t.at(CAPTURE_MAX_WAIT_MS)
        await t.keeper.tick()
        expect(t.api.save).not.toHaveBeenCalled()
    })

    it("hands out inherit-cursor once per pane per run, and only after a block", async () => {
        const t = setup()
        t.files.set(SHELL_ID, { kind: "text", text: "x" })
        expect(t.keeper.takeInheritCursor(SHELL_ID)).toBe(false) // nothing restored yet
        await t.keeper.restoreFor(SHELL_ID)
        await t.keeper.restoreFor(SHELL_ID) // remount: cached, does not re-arm
        expect(t.keeper.takeInheritCursor(SHELL_ID)).toBe(true)
        expect(t.keeper.takeInheritCursor(SHELL_ID)).toBe(false)
        await t.keeper.restoreFor("empty")
        expect(t.keeper.takeInheritCursor("empty")).toBe(false)
    })

    it("a failed read shows nothing rather than throwing into the pane", async () => {
        const t = setup()
        t.api.read.mockRejectedValueOnce(new Error("ipc gone"))
        expect(await t.keeper.restoreFor(SHELL_ID)).toBe("")
    })
})
