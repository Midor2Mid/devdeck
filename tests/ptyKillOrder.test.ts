import { describe, it, expect, vi } from "vitest"

// The kill order is the fix for a leak: taskkill first left node-pty nothing to
// close, and one conhost.exe per closed pane lived until DevDeck quit.
// proc.kill() must come first, then the tree walk (perf-2026-12-30.md #1).
const calls: string[] = []
vi.mock("@lydell/node-pty", () => ({
    spawn: (): unknown => ({
        pid: 4242,
        onData: (): void => undefined,
        onExit: (): void => undefined,
        write: (): void => undefined,
        resize: (): void => undefined,
        kill: (): void => {
            calls.push("proc.kill")
        },
        _agent: {
            _inSocket: {
                destroyed: false,
                destroy(): void {
                    calls.push("inSocket.destroy")
                }
            }
        }
    })
}))
vi.mock("child_process", async (orig) => ({
    ...(await orig<typeof import("child_process")>()),
    spawnSync: (file: string, args: string[]): unknown => {
        calls.push(`${String(file).toLowerCase().endsWith("taskkill.exe") ? "taskkill" : file} ${args.join(" ")}`)
        return { status: 0 }
    }
}))
vi.mock("../src/main/sysExe", () => ({ system32Exe: (): string => "C:\\Windows\\System32\\taskkill.exe" }))

const pty = await import("../src/main/pty")

describe.runIf(process.platform === "win32")("closing a pane", () => {
    it("kills the pty before walking its tree", () => {
        pty.createPty({ id: "k1" })
        calls.length = 0
        pty.killPty("k1")
        expect(calls).toEqual(["proc.kill", "inSocket.destroy", "taskkill /T /F /PID 4242"])
    })

    it("skips a pty without node-pty's agent shape", () => {
        expect(() => pty.closeInputPipe({})).not.toThrow()
        expect(() => pty.closeInputPipe({ _agent: { _inSocket: { destroyed: true } } })).not.toThrow()
        expect(() => pty.closeInputPipe(null)).not.toThrow()
    })
})
