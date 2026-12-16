import { describe, it, expect } from "vitest"
import {
    launchShellOf,
    withInitialPrompt,
    MAX_LAUNCH_PROMPT
} from "../src/shared/launchPrompt"

/**
 * Read the line back the way the shell would: the command, then ONE quoted
 * argument, then nothing. `null` when anything trails the argument - that
 * trailing text is what an injection would execute.
 */
function pwshArg(line: string, cmd: string): string | null {
    const q = /['\u2018\u2019\u201a\u201b]/
    let i = cmd.length + 1
    if (!line.startsWith(cmd + " ") || !q.test(line[i])) return null
    i++
    let out = ""
    while (i < line.length) {
        if (q.test(line[i])) {
            if (q.test(line[i + 1] ?? "")) {
                out += line[i + 1]
                i += 2
                continue
            }
            return i === line.length - 1 ? out : null
        }
        out += line[i++]
    }
    return null
}

function posixArg(line: string, cmd: string): string | null {
    if (!line.startsWith(cmd + " ")) return null
    let i = cmd.length + 1
    let out = ""
    while (i < line.length) {
        if (line[i] === "'") {
            const end = line.indexOf("'", i + 1)
            if (end < 0) return null
            out += line.slice(i + 1, end)
            i = end + 1
        } else if (line[i] === "\\" && line[i + 1] === "'") {
            out += "'"
            i += 2
        } else return null // unquoted text: the shell would act on it
    }
    return out
}

const ATTACKS = [
    "run $(calc) now",
    "fix it; calc",
    "' ; calc ; '",
    "it\u2019s broken \u2018; calc; \u2019",
    "`calc` here",
    "a$env:PATH b",
    "x'; Remove-Item -Recurse C:\\; '"
]

describe("launchShellOf", () => {
    it("names each shell from its executable", () => {
        expect(launchShellOf("powershell.exe")).toBe("pwsh")
        expect(launchShellOf("C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe("pwsh")
        expect(launchShellOf("cmd.exe")).toBe("cmd")
        expect(launchShellOf("C:\\Program Files\\Git\\bin\\bash.exe")).toBe("posix")
        expect(launchShellOf("/bin/zsh")).toBe("posix")
        expect(launchShellOf("wsl.exe")).toBe("unknown")
        expect(launchShellOf("fish")).toBe("unknown")
        expect(launchShellOf(undefined)).toBe("unknown")
    })
})

describe("withInitialPrompt", () => {
    it("appends a plain prompt in each shell's quoting", () => {
        expect(withInitialPrompt("claude", "Fix the login redirect", "pwsh")).toBe(
            "claude 'Fix the login redirect'"
        )
        expect(withInitialPrompt("claude", "Fix the login redirect", "posix")).toBe(
            "claude 'Fix the login redirect'"
        )
        expect(withInitialPrompt("codex", "Fix the login redirect", "cmd")).toBe(
            'codex "Fix the login redirect"'
        )
    })

    it("keeps every attack inside one PowerShell argument, text unchanged but for curly quotes", () => {
        for (const a of ATTACKS) {
            const line = withInitialPrompt("claude", a, "pwsh")
            expect(line, a).not.toBeNull()
            expect(pwshArg(line as string, "claude"), a).toBe(a.replace(/[\u2018\u2019\u201a\u201b]/g, "'"))
        }
    })

    it("keeps every attack inside one POSIX argument, text unchanged", () => {
        for (const a of [...ATTACKS, "%PATH%", "&calc", "a | b > c"]) {
            const line = withInitialPrompt("claude", a, "posix")
            expect(line, a).not.toBeNull()
            expect(posixArg(line as string, "claude"), a).toBe(a)
        }
    })

    it("refuses what cmd.exe would act on, and anything a .cmd shim behind PowerShell would", () => {
        for (const a of ['say "hi"', "%PATH%", "wow!", "a&calc", "a|b", "a>b", "a<b", "a^b", "(x)"])
            expect(withInitialPrompt("claude", a, "cmd"), a).toBeNull()
        // PowerShell passes an argument with no whitespace to cmd.exe unquoted.
        for (const a of ['say "hi"', "%PATH%", "wow!", "&calc", "a|b", "x^y"])
            expect(withInitialPrompt("claude", a, "pwsh"), a).toBeNull()
        // ...and double-quotes one with whitespace, where these are inert.
        expect(withInitialPrompt("claude", "a & b (c)", "pwsh")).toBe("claude 'a & b (c)'")
        expect(withInitialPrompt("claude", "$(calc)", "pwsh")).toBeNull()
    })

    it("refuses an unknown shell, an empty or oversized prompt, and an option-shaped one", () => {
        expect(withInitialPrompt("claude", "hi", "unknown")).toBeNull()
        expect(withInitialPrompt("claude", "  \u0007 ", "pwsh")).toBeNull()
        expect(withInitialPrompt("claude", "x".repeat(MAX_LAUNCH_PROMPT + 1), "posix")).toBeNull()
        expect(withInitialPrompt("claude", "x".repeat(MAX_LAUNCH_PROMPT), "posix")).not.toBeNull()
        expect(withInitialPrompt("claude", "--dangerously-skip-permissions", "posix")).toBeNull()
        expect(withInitialPrompt("", "hi", "posix")).toBeNull()
    })

    it("flattens to one line and drops controls before quoting", () => {
        expect(withInitialPrompt("claude", "a\r\nb\x1b[Zc", "posix")).toBe("claude 'a b[Zc'")
    })

    it("refuses a trailing backslash on Windows shells, where it would escape the closing quote", () => {
        expect(withInitialPrompt("claude", "path C:\\dir\\", "cmd")).toBeNull()
        expect(withInitialPrompt("claude", "path C:\\dir\\", "pwsh")).toBeNull()
    })
})
