import { describe, it, expect } from "vitest"
import { detectGitBash, gitBashProblem, gitRootCandidates, isLocalDrivePath, parseRegInstallPath, regExePath } from "../src/main/gitBash"

// audit2 TERMINAL-3: Git installed at D:\Working Tools\Git was invisible to a
// hard-coded C:\Program Files\Git\bin\bash.exe.
const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }

describe("Git Bash discovery", () => {
    it("derives the install root from PATH's git.exe, whichever folder it is in", () => {
        for (const exe of [
            "D:\\Working Tools\\Git\\cmd\\git.exe",
            "D:\\Working Tools\\Git\\bin\\git.exe",
            "D:\\Working Tools\\Git\\mingw64\\bin\\git.exe"
        ]) {
            expect(gitRootCandidates({ gitExe: exe, registryRoots: [], env })[0]).toBe("D:\\Working Tools\\Git")
        }
    })

    it("tries PATH, then the registry, then the default folders, without repeats", () => {
        const roots = gitRootCandidates({
            gitExe: null,
            registryRoots: ["E:\\Git", "c:\\program files\\git\\"],
            env
        })
        expect(roots).toEqual([
            "E:\\Git",
            "c:\\program files\\git\\",
            "C:\\Program Files (x86)\\Git",
            "C:\\Users\\u\\AppData\\Local\\Programs\\Git"
        ])
    })

    it("reads InstallPath out of reg query's output", () => {
        const out = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\GitForWindows\r\n    InstallPath    REG_SZ    D:\\Working Tools\\Git\r\n\r\n"
        expect(parseRegInstallPath(out)).toEqual(["D:\\Working Tools\\Git"])
        expect(parseRegInstallPath("ERROR: The system was unable to find the specified registry key")).toEqual([])
    })

    it("returns the first root whose bin\\bash.exe exists", () => {
        const found = detectGitBash({
            platform: "win32",
            gitExe: "D:\\Working Tools\\Git\\cmd\\git.exe",
            registryRoots: () => [],
            env,
            exists: (p) => p === "D:\\Working Tools\\Git\\bin\\bash.exe"
        })
        expect(found).toBe("D:\\Working Tools\\Git\\bin\\bash.exe")
    })

    it("answers null - not a guess - when nothing exists, and off Windows", () => {
        expect(detectGitBash({ platform: "win32", gitExe: null, registryRoots: () => [], env, exists: () => false })).toBeNull()
        expect(detectGitBash({ platform: "linux", gitExe: null, registryRoots: () => [], env, exists: () => true })).toBeNull()
    })
})

describe("a Git Bash path typed into Settings", () => {
    const yes = (): boolean => true
    it("accepts an existing absolute bash.exe", () => {
        expect(gitBashProblem("D:\\Working Tools\\Git\\bin\\bash.exe", yes)).toBeNull()
        expect(gitBashProblem("  E:/Git/usr/bin/BASH.EXE ", yes)).toBeNull()
    })
    it("refuses what is not one, saying why", () => {
        expect(gitBashProblem("", yes)).toMatch(/No path/)
        expect(gitBashProblem(42, yes)).toMatch(/No path/)
        expect(gitBashProblem("bin\\bash.exe", yes)).toMatch(/full path/)
        expect(gitBashProblem("C:\\Git\\bin\\sh.exe", yes)).toMatch(/isn't bash.exe/)
        expect(gitBashProblem("C:\\Windows\\System32\\bash.exe", yes)).toMatch(/WSL/)
        expect(gitBashProblem("C:/Windows/System32/bash.exe", yes)).toMatch(/WSL/)
    })

    // audit2 security finding 3: judged on the canonical path, not the text.
    it("refuses WSL's bash however the System32 dir is spelled", () => {
        for (const p of [
            "C:\\Windows\\System32\\..\\System32\\bash.exe",
            "C:\\Windows\\System32\\.\\bash.exe",
            "C:\\WINDOWS~1\\System32\\bash.exe",
            "C:\\Windows\\System32\\\\bash.exe",
            "C:\\Windows\\System32.\\bash.exe",
            "C:\\Windows\\SysNative \\bash.exe"
        ])
            expect(gitBashProblem(p, yes), p).not.toBeNull()
        // A link or 8.3 name realpath expands to System32 is refused too.
        expect(gitBashProblem("D:\\link\\bash.exe", yes, () => "C:\\Windows\\System32\\bash.exe")).toMatch(/WSL/)
        // ...and a real Git Bash is still accepted after canonicalising.
        expect(gitBashProblem("D:\\Git\\bin\\..\\bin\\bash.exe", yes, () => null)).toBeNull()
        expect(gitBashProblem("C:\\Git\\bin\\bash.exe", () => false)).toMatch(/No file/)
    })
})

// Security review: untrusted search path and UNC/NTLM leak.
describe("Git Bash discovery never touches a network path or a bare reg", () => {
    it("refuses UNC and device paths before any filesystem access", () => {
        const touched: string[] = []
        const spy = (p: string): boolean => {
            touched.push(p)
            return true
        }
        for (const p of ["\\\\server\\share\\bin\\bash.exe", "//server/share/bash.exe", "\\\\?\\C:\\Git\\bin\\bash.exe", "\\\\.\\C:\\bash.exe"]) {
            expect(gitBashProblem(p, spy)).toMatch(/Network and device paths/)
        }
        expect(touched).toEqual([])
        expect(isLocalDrivePath("C:\\Git")).toBe(true)
        expect(isLocalDrivePath("\\\\host\\Git")).toBe(false)
    })

    it("drops UNC roots from every source, the registry and PATH included", () => {
        const roots = gitRootCandidates({ gitExe: "\\\\evil\\Git\\cmd\\git.exe", registryRoots: ["\\\\evil\\Git", "E:\\Git"], env: {} })
        expect(roots).toEqual(["E:\\Git"])
    })

    it("runs reg.exe by absolute path under the Windows directory, from System32", () => {
        expect(regExePath({ SystemRoot: "C:\\Windows" })).toEqual({
            exe: "C:\\Windows\\System32\\reg.exe",
            cwd: "C:\\Windows\\System32"
        })
        expect(regExePath({ windir: "D:\\WIN" })?.exe).toBe("D:\\WIN\\System32\\reg.exe")
        expect(regExePath({ SystemRoot: "\\\\host\\Windows" })).toBeNull()
    })

    it("does not ask the registry when PATH's git already answered", () => {
        let asked = 0
        const found = detectGitBash({
            platform: "win32",
            gitExe: "D:\\Git\\cmd\\git.exe",
            registryRoots: () => {
                asked++
                return []
            },
            env: {},
            exists: (p) => p === "D:\\Git\\bin\\bash.exe"
        })
        expect(found).toBe("D:\\Git\\bin\\bash.exe")
        expect(asked).toBe(0)
    })
})
