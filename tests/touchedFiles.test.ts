import { describe, it, expect } from "vitest"
import { readdirSync } from "node:fs"
import { dirname } from "node:path"
import { parseNamesZ, parseStatusZ, touchedFiles } from "../src/main/touchedFiles"
import type { GitResult } from "../src/main/worktrees"
import { g, tempRepo } from "./helpers/realGit"

describe("parseStatusZ", () => {
    it("reads paths, keeps the new name of a rename and drops the old, in either column", () => {
        const out = " M src/a.ts\0?? new file.ts\0R  src/new.ts\0src/old.ts\0 R n2\0o2\0A  b.ts\0"
        expect(parseStatusZ(out)).toEqual(["src/a.ts", "new file.ts", "src/new.ts", "n2", "b.ts"])
    })
    it("empty is empty", () => {
        expect(parseStatusZ("")).toEqual([])
        expect(parseNamesZ("")).toEqual([])
    })
})

describe("touchedFiles", () => {
    it("unions uncommitted files with the branch's own changes since the merge-base", async () => {
        const asked: string[] = []
        const git = async (_cwd: string, args: string[]): Promise<GitResult> => {
            const k = args.join(" ")
            asked.push(k)
            if (args[0] === "status") return { ok: true, stdout: " M a.ts\0", stderr: "" }
            if (k === "rev-parse --verify --quiet --end-of-options refs/heads/main") return { ok: true, stdout: "", stderr: "" }
            if (k === "diff --name-only -z --end-of-options main...HEAD") return { ok: true, stdout: "a.ts\0b.ts\0", stderr: "" }
            return { ok: false, stdout: "", stderr: "" }
        }
        expect(await touchedFiles("w", git)).toEqual({ ok: true, files: ["a.ts", "b.ts"] })
        expect(asked).toContain("diff --name-only -z --end-of-options main...HEAD")
    })
    it("a failed status is unknown, not none", async () => {
        const git = async (): Promise<GitResult> => ({ ok: false, stdout: "", stderr: "" })
        expect(await touchedFiles("w", git)).toEqual({ ok: false, files: [] })
    })

    // The Important: origin/HEAD is repo metadata, and `--output=…` is a valid
    // refname. Passed to `git diff` it wrote a file. Real git, because only
    // real git's option parser can show it.
    it("an origin/HEAD named --output=... does not make git write a file", async () => {
        const d = tempRepo()
        const ref = "refs/remotes/origin/--output=pwned"
        g(d, "update-ref", ref, "HEAD")
        g(d, "symbolic-ref", "refs/remotes/origin/HEAD", ref)
        await touchedFiles(d)
        const planted = (dir: string) => readdirSync(dir).filter((f) => f.startsWith("pwned"))
        expect(planted(d)).toEqual([])
        expect(planted(dirname(d))).toEqual([])
    })
})
