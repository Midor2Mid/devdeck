import { describe, it, expect, vi } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

// HEAD fails to resolve both outside a repo and in a repo with no commit yet;
// only `rev-parse --is-inside-work-tree` tells the two apart.
let insideWorkTree = false
vi.mock("child_process", () => ({
    execFile: (_cmd: string, args: string[], _opts: unknown, cb: (e: Error | null, stdout: string) => void): void => {
        if (args.includes("--is-inside-work-tree") && insideWorkTree) cb(null, "true\n")
        else cb(new Error("fatal"), "")
    },
    spawn: (): unknown => ({ on: () => undefined })
}))

const { gitStatus } = await import("../src/main/git")

describe("gitStatus on a repo with no commit yet", () => {
    it("flags a fresh git init as unborn, not as no repository", async () => {
        insideWorkTree = true
        const g = await gitStatus(mkdtempSync(join(tmpdir(), "gs-")))
        expect(g.isRepo).toBe(false)
        expect(g.unborn).toBe(true)
        expect(g.changes).toBe(0)
    })

    it("leaves a plain folder unflagged", async () => {
        insideWorkTree = false
        const g = await gitStatus(mkdtempSync(join(tmpdir(), "gs-")))
        expect(g.unborn).toBeUndefined()
    })
})
