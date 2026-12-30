import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { gitBin } from "../src/main/gitBin"
import { changeStats, countLines, parseNumstatZ } from "../src/main/gitNumstat"

describe("parseNumstatZ", () => {
    it("reads plain, binary and renamed entries", () => {
        const out = ["2\t1\tsrc/cart.ts", "-\t-\tbin.dat", "0\t0\t", "src/old.ts", "src/new.ts", "5\t0\tsrc/a b.ts", ""].join("\0")
        expect(parseNumstatZ(out)).toEqual({
            "src/cart.ts": { add: 2, del: 1 },
            "bin.dat": "binary",
            "src/new.ts": { add: 0, del: 0 },
            "src/a b.ts": { add: 5, del: 0 }
        })
    })
    it("is empty for no output", () => {
        expect(parseNumstatZ("")).toEqual({})
    })
})

describe("countLines", () => {
    it("counts a last line with no newline", () => {
        expect(countLines(Buffer.from("a\nb"))).toEqual({ add: 2, del: 0 })
        expect(countLines(Buffer.from("a\nb\n"))).toEqual({ add: 2, del: 0 })
        expect(countLines(Buffer.from(""))).toEqual({ add: 0, del: 0 })
    })
    it("calls a file with a NUL binary, as git does", () => {
        expect(countLines(Buffer.from([65, 0, 66]))).toBe("binary")
    })
})

const bin = gitBin()

describe.runIf(bin !== null)("changeStats on a real repo", () => {
    let dir = ""
    const git = (...a: string[]): string =>
        execFileSync(bin!, ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, encoding: "utf8" })

    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), "numstat-"))
        git("init", "-q")
        mkdirSync(join(dir, "src"))
        writeFileSync(join(dir, "src", "cart.ts"), "a\nb\nc\n")
        git("add", "-A")
        git("commit", "-qm", "init")
    })
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    it("counts tracked edits against HEAD and untracked files as added", async () => {
        writeFileSync(join(dir, "src", "cart.ts"), "a\nB\nc\nd\n")
        writeFileSync(join(dir, "src", "new.ts"), "x\ny\n")
        const s = await changeStats(dir)
        expect(s["src/cart.ts"]).toEqual({ add: 2, del: 1 })
        expect(s["src/new.ts"]).toEqual({ add: 2, del: 0 })
    })

    it("works before the first commit", async () => {
        const fresh = mkdtempSync(join(tmpdir(), "numstat0-"))
        try {
            execFileSync(bin!, ["init", "-q"], { cwd: fresh })
            writeFileSync(join(fresh, "a.txt"), "1\n2\n3\n")
            const s = await changeStats(fresh)
            expect(s["a.txt"]).toEqual({ add: 3, del: 0 })
        } finally {
            rmSync(fresh, { recursive: true, force: true })
        }
    })
})
