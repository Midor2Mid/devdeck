import { describe, it, expect } from "vitest"
import { gitBin, readOnlyGitEnv } from "../src/main/gitBin"

describe("gitBin", () => {
    it("skips relative and empty PATH entries so a repo cannot plant git", () => {
        const env = { PATH: ["", ".", "rel\\dir", "C:\\Git\\cmd"].join(";") }
        const seen: string[] = []
        const p = gitBin(env, "win32", (f) => {
            seen.push(f)
            return f.startsWith("C:\\Git\\cmd")
        })
        expect(p).toMatch(/^C:\\Git\\cmd.git\.exe$/)
        expect(seen.every((f) => f.startsWith("C:\\Git"))).toBe(true)
    })

    it("falls back to bare git when PATH has none", () => {
        expect(gitBin({ PATH: "C:\\nothing" }, "win32", () => false)).toBe("git")
    })
})

describe("readOnlyGitEnv", () => {
    it("disables lazy fetch, prompts and every transport", () => {
        const e = readOnlyGitEnv({ PATH: "x" })
        expect(e.GIT_NO_LAZY_FETCH).toBe("1")
        expect(e.GIT_TERMINAL_PROMPT).toBe("0")
        expect(e.GIT_ALLOW_PROTOCOL).toBe("")
        expect(e.PATH).toBe("x")
    })
})
