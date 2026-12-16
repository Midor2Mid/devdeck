import { describe, it, expect } from "vitest"
import {
    launchShellOf,
    withInitialPrompt,
    cardLaunchPrompt,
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
        for (const a of [...ATTACKS, "50% of %PATH%", "a &calc", "a | b > c", 'say "hi" !']) {
            const line = withInitialPrompt("claude", a, "posix")
            expect(line, a).not.toBeNull()
            expect(posixArg(line as string, "claude"), a).toBe(a)
        }
    })

    // R1: `claude [options] [command] [prompt]` - one token is argv a CLI may
    // read as a subcommand (`claude update`, `codex logout`) or an option.
    it("refuses a one-word or option-shaped prompt on every shell", () => {
        for (const shell of ["pwsh", "posix", "cmd"] as const) {
            for (const a of ["update", "logout", "doctor", "e", "-p evil", "--dangerously-skip-permissions now"])
                expect(withInitialPrompt("claude", a, shell), `${shell}: ${a}`).toBeNull()
        }
    })

    // R2: a card's ordinary punctuation must not push a known CLI onto the typed
    // path, so what cmd.exe would act on becomes a fullwidth look-alike.
    it("maps what cmd.exe would act on to look-alikes on PowerShell, instead of refusing", () => {
        expect(withInitialPrompt("claude", "Task: 100% done!", "pwsh")).toBe("claude 'Task: 100\uff05 done\uff01'")
        expect(withInitialPrompt("claude", 'Task: say "hi"', "pwsh")).toBe("claude 'Task: say \uff02hi\uff02'")
        // Inert inside the double quotes PowerShell adds for an argument with spaces.
        expect(withInitialPrompt("claude", "a & b (c)", "pwsh")).toBe("claude 'a & b (c)'")
    })

    it("maps every cmd.exe metacharacter to a look-alike on cmd", () => {
        expect(withInitialPrompt("codex", 'Task: say "hi" 100% done! a&b|c<d>e^f (g)', "cmd")).toBe(
            'codex "Task: say \uff02hi\uff02 100\uff05 done\uff01 a\uff06b\uff5cc\uff1cd\uff1ee\uff3ef \uff08g\uff09"'
        )
    })

    it("turns a trailing backslash into a look-alike on Windows shells, where it would escape the quote", () => {
        expect(withInitialPrompt("claude", "path C:\\dir\\", "cmd")).toBe('claude "path C:\\dir\uff3c"')
        expect(withInitialPrompt("claude", "path C:\\dir\\", "pwsh")).toBe("claude 'path C:\\dir\uff3c'")
        expect(withInitialPrompt("claude", "path C:\\dir\\", "posix")).toBe("claude 'path C:\\dir\\'")
    })

    it("refuses an unknown shell, and an empty or oversized prompt", () => {
        expect(withInitialPrompt("claude", "hi there", "unknown")).toBeNull()
        expect(withInitialPrompt("claude", "  \u0007 ", "pwsh")).toBeNull()
        const big = "x ".repeat(MAX_LAUNCH_PROMPT)
        expect(withInitialPrompt("claude", big.slice(0, MAX_LAUNCH_PROMPT + 1) + "y", "posix")).toBeNull()
        expect(withInitialPrompt("claude", big.slice(0, MAX_LAUNCH_PROMPT - 1) + "y", "posix")).not.toBeNull()
        expect(withInitialPrompt("", "hi there", "posix")).toBeNull()
    })

    it("flattens to one line and drops controls before quoting", () => {
        expect(withInitialPrompt("claude", "a\r\nb\x1b[Zc", "posix")).toBe("claude 'a b[Zc'")
    })
})

describe("cardLaunchPrompt", () => {
    it("always gives several words that cannot start with a dash", () => {
        for (const t of ["update", "logout", "-p evil", "100% done!", 'say "hi"', ""]) {
            const p = cardLaunchPrompt(t)
            expect(p.startsWith("Task: "), t).toBe(true)
            for (const shell of ["pwsh", "posix", "cmd"] as const)
                if (t) expect(withInitialPrompt("claude", p, shell), `${shell}: ${t}`).not.toBeNull()
        }
        expect(cardLaunchPrompt("update")).toBe("Task: update")
        expect(withInitialPrompt("claude", cardLaunchPrompt("-p evil"), "posix")).toBe("claude 'Task: -p evil'")
    })
})
