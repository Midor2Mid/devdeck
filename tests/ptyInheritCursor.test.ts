import { describe, it, expect, beforeEach, vi } from "vitest"
import { Terminal } from "@xterm/xterm"

// Round-6 Track D review, M1: with ConPTY's inherit-cursor flag the session
// opens with `ESC[6n`. Kept in main's replay buffer, every later replay made a
// fresh xterm answer it, and the answer reached the live shell as F3 (cmd.exe
// retyped the last command).

interface Fake {
    onDataCb?: (d: string) => void
    opts?: Record<string, unknown>
}
let fakes: Fake[] = []

vi.mock("@lydell/node-pty", () => ({
    spawn: (_file: string, _args: string[], opts: Record<string, unknown>): unknown => {
        const f: Fake = { opts }
        fakes.push(f)
        return {
            onData: (cb: (d: string) => void): void => {
                f.onDataCb = cb
            },
            onExit: (): void => undefined,
            write: (): void => undefined,
            resize: (): void => undefined,
            kill: (): void => undefined
        }
    }
}))

const pty = await import("../src/main/pty")

const ID = "t-inherit"
const DSR = "\x1b[6n"
const feed = (s: string): void => fakes[fakes.length - 1].onDataCb?.(s)

/** What a fresh, never-opened xterm types back when `bytes` are replayed into it. */
async function repliesTo(bytes: string): Promise<string[]> {
    const t = new Terminal({ cols: 80, rows: 24, allowProposedApi: true })
    const typed: string[] = []
    t.onData((d) => typed.push(d))
    await new Promise<void>((r) => t.write(bytes, r))
    t.dispose()
    return typed
}

describe("inherit-cursor spawn: the opening cursor query is live, never kept", () => {
    let live: string[] = []
    const onData = (d: { id: string; data: string }): void => {
        if (d.id === ID) live.push(d.data)
    }
    beforeEach(() => {
        fakes = []
        live = []
        pty.killAll()
        pty.ptyEvents.removeListener("data", onData)
        pty.ptyEvents.on("data", onData)
    })

    it("hands the query to the mounted xterm but keeps it out of the replay buffer", () => {
        pty.createPty({ id: ID, inheritCursor: true })
        feed(`${DSR}\x1b[mPS C:\\> `)
        expect(live.join("")).toContain(DSR)
        expect(pty.getBuffer(ID)).not.toContain(DSR)
        expect(pty.getBuffer(ID)).toBe("\x1b[mPS C:\\> ")
    })

    it("catches the query split across chunks", () => {
        pty.createPty({ id: ID, inheritCursor: true })
        feed("\x1b[")
        feed("6")
        feed("n\x1b[mPS> ")
        expect(pty.getBuffer(ID)).toBe("\x1b[mPS> ")
    })

    // audit2 fix2: the bundled conpty.dll opens every session with a DA1
    // query (`ESC[c`) that a late-mounted pane answered into PowerShell's
    // input as `[?1;2c`. The inbox ConPTY sends none; pin the choice.
    it("spawns on the inbox ConPTY, never node-pty's bundled conpty.dll", () => {
        pty.createPty({ id: ID })
        expect(fakes[fakes.length - 1].opts?.useConptyDll).toBe(false)
    })

    // Some ConPTY builds ask again after a resize, so a
    // later query is a real case. Any kept query is answered again by
    // whatever replays the buffer, into a process that did not ask.
    it("drops every query, not only the opening one, and still sends each one live", () => {
        pty.createPty({ id: ID, inheritCursor: true })
        feed(`${DSR}PS> `)
        feed(`vim${DSR}`)
        expect(pty.getBuffer(ID)).toBe(`PS> vim`)
        expect(live.join("")).toBe(`${DSR}PS> vim${DSR}`)
    })

    it("keeps a first chunk that is not the query untouched", () => {
        pty.createPty({ id: ID, inheritCursor: true })
        feed("\x1b[mhello")
        expect(pty.getBuffer(ID)).toBe("\x1b[mhello")
    })

    it("strips the query from an ordinary spawn's buffer too, and nothing else", () => {
        pty.createPty({ id: ID })
        feed(`${DSR}PS> \x1b[31mred\x1b[m`)
        expect(pty.getBuffer(ID)).toBe(`PS> \x1b[31mred\x1b[m`)
    })

    it("holds a trailing prefix of the query until the next chunk decides it", () => {
        expect(pty.stripCursorQueries("", "abc\x1b[")).toEqual({ kept: "abc", carry: "\x1b[" })
        expect(pty.stripCursorQueries("\x1b[", "6nX")).toEqual({ kept: "X", carry: "" })
        expect(pty.stripCursorQueries("\x1b[", "31m")).toEqual({ kept: "\x1b[31m", carry: "" })
    })

    it("regression: replaying the kept buffer into a fresh xterm types nothing into the pty", async () => {
        pty.createPty({ id: ID, inheritCursor: true })
        feed(`${DSR}\x1b[mPS C:\\> `)
        expect(await repliesTo(pty.getBuffer(ID))).toEqual([])
    })

    it("control: the raw opening chunk WOULD make a fresh xterm answer (the hazard the strip removes)", async () => {
        const typed = await repliesTo(`${DSR}\x1b[mPS C:\\> `)
        expect(typed.join("")).toMatch(/^\x1b\[\d+;\d+R$/)
    })

    it("asks ConPTY to inherit the cursor only for a non-agent spawn on Windows", () => {
        pty.createPty({ id: ID, inheritCursor: true })
        const shell = fakes[fakes.length - 1].opts?.conptyInheritCursor
        pty.killAll()
        pty.createPty({ id: ID, inheritCursor: true, agentId: "claude" })
        const agent = fakes[fakes.length - 1].opts?.conptyInheritCursor
        expect(agent).toBeUndefined()
        expect(shell).toBe(process.platform === "win32" ? true : undefined)
    })
})
