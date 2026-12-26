import { describe, it, expect } from "vitest"
import { PS_RESIZE_FIX, isWindowsPowerShell, withResizeFix } from "../src/main/psResizeFix"

const PS = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"

function decoded(args: string[]): string {
    const i = args.indexOf("-EncodedCommand")
    return Buffer.from(args[i + 1], "base64").toString("utf16le")
}

describe("withResizeFix", () => {
    it("adds the handler to an interactive Windows PowerShell, after its own args", () => {
        const args = withResizeFix(PS, ["-NoLogo"], "win32")
        expect(args.slice(0, 3)).toEqual(["-NoLogo", "-NoExit", "-EncodedCommand"])
        expect(decoded(args)).toBe(PS_RESIZE_FIX)
    })

    it("recognises the bare name and any case", () => {
        expect(isWindowsPowerShell("powershell.exe")).toBe(true)
        expect(isWindowsPowerShell("C:\\X\\PowerShell.EXE")).toBe(true)
        expect(isWindowsPowerShell("pwsh.exe")).toBe(false)
        expect(isWindowsPowerShell("cmd.exe")).toBe(false)
    })

    it("leaves other shells and other platforms alone", () => {
        expect(withResizeFix("pwsh.exe", ["-NoLogo"], "win32")).toEqual(["-NoLogo"])
        expect(withResizeFix("C:\\Git\\bin\\bash.exe", ["--login", "-i"], "win32")).toEqual(["--login", "-i"])
        expect(withResizeFix("powershell.exe", ["-NoLogo"], "linux")).toEqual(["-NoLogo"])
    })

    it("never adds a second command to one that already runs something", () => {
        for (const extra of [
            ["-Command", "npm run dev"],
            ["-c", "x"],
            ["-com", "x"],
            ["-File", "a.ps1"],
            ["-EncodedCommand", "AAA="],
            ["-ec", "AAA="],
            ["-e", "AAA="],
            ["-NonInteractive"],
            ["/Command", "x"]
        ]) {
            expect(withResizeFix(PS, ["-NoLogo", ...extra], "win32"), extra.join(" ")).toEqual(["-NoLogo", ...extra])
        }
    })

    it("still applies alongside options that run nothing", () => {
        const args = withResizeFix(PS, ["-NoLogo", "-ExecutionPolicy", "Bypass", "-NoProfile"], "win32")
        expect(args).toContain("-EncodedCommand")
    })
})

describe("the handler script", () => {
    it("acts only while PSReadLine below 2.2 is idle at its prompt, and swallows failures", () => {
        expect(PS_RESIZE_FIX).toContain("PowerShell.OnIdle")
        expect(PS_RESIZE_FIX).toContain("-SupportEvent")
        expect(PS_RESIZE_FIX).toContain("[version]'2.2'")
        expect(PS_RESIZE_FIX).toContain("catch { }")
        // Wide characters take two cells; the origin is counted in cells.
        expect(PS_RESIZE_FIX).toContain("LengthInBufferCells")
    })

    it("fits comfortably on a command line", () => {
        expect(withResizeFix(PS, [], "win32").join(" ").length).toBeLessThan(8000)
    })
})
