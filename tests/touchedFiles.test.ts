import { describe, it, expect } from "vitest"
import { parseNamesZ, parseStatusZ, touchedFiles } from "../src/main/touchedFiles"
import type { GitResult } from "../src/main/worktrees"

describe("parseStatusZ", () => {
    it("reads paths, keeps the new name of a rename and drops the old", () => {
        const out = " M src/a.ts\0?? new file.ts\0R  src/new.ts\0src/old.ts\0A  b.ts\0"
        expect(parseStatusZ(out)).toEqual(["src/a.ts", "new file.ts", "src/new.ts", "b.ts"])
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
            if (k === "rev-parse --verify --quiet refs/heads/main") return { ok: true, stdout: "", stderr: "" }
            if (k === "diff --name-only -z main...HEAD") return { ok: true, stdout: "a.ts\0b.ts\0", stderr: "" }
            return { ok: false, stdout: "", stderr: "" }
        }
        expect(await touchedFiles("w", git)).toEqual({ ok: true, files: ["a.ts", "b.ts"] })
        expect(asked).toContain("diff --name-only -z main...HEAD")
    })
    it("a failed status is unknown, not none", async () => {
        const git = async (): Promise<GitResult> => ({ ok: false, stdout: "", stderr: "" })
        expect(await touchedFiles("w", git)).toEqual({ ok: false, files: [] })
    })
})
