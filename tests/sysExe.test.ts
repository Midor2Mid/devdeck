import { describe, it, expect } from "vitest"
import { system32Exe } from "../src/main/sysExe"
import { findOnPath } from "../src/main/gitBin"

describe("system32Exe", () => {
    it("names System32 under SystemRoot outright", () => {
        expect(system32Exe("tasklist", { SystemRoot: "C:\\Windows" }, "win32")).toBe("C:\\Windows\\System32\\tasklist.exe")
        expect(system32Exe("taskkill", { windir: "D:\\WIN" }, "win32")).toBe("D:\\WIN\\System32\\taskkill.exe")
    })
    it("refuses a non-local Windows directory and non-Windows platforms", () => {
        expect(system32Exe("netstat", { SystemRoot: "\\\\evil\\share" }, "win32")).toBeNull()
        expect(system32Exe("netstat", { SystemRoot: "Windows" }, "win32")).toBeNull()
        expect(system32Exe("netstat", { SystemRoot: "C:\\Windows" }, "linux")).toBeNull()
    })
})

describe("findOnPath", () => {
    it("skips relative, empty and root-relative entries (they resolve against the cwd)", () => {
        const seen: string[] = []
        const p = findOnPath("docker", { PATH: ["", ".", "bin", "\\tools", "C:\\Docker\\bin"].join(";") }, "win32", (f) => {
            seen.push(f)
            return true
        })
        expect(p).toBe("C:\\Docker\\bin\\docker.exe")
        expect(seen).toEqual(["C:\\Docker\\bin\\docker.exe"])
    })
})
