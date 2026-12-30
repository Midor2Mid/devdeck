import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { gitBin } from "../src/main/gitBin"
import { changeStats, countLines, countLinesStream, mapLimit, parseNumstatZ } from "../src/main/gitNumstat"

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

async function* chunks(...parts: (string | number[])[]): AsyncIterable<Buffer> {
    for (const p of parts) yield Buffer.from(p as string)
}

describe("countLinesStream", () => {
    it("agrees with countLines across chunk boundaries", async () => {
        expect(await countLinesStream(chunks("a\nb", "\nc"))).toEqual({ add: 3, del: 0 })
        expect(await countLinesStream(chunks("a\n", "b\n"))).toEqual({ add: 2, del: 0 })
        expect(await countLinesStream(chunks())).toEqual({ add: 0, del: 0 })
        expect(await countLinesStream(chunks("", ""))).toEqual({ add: 0, del: 0 })
    })
    it("calls a NUL in the first 8 KB binary, even in a later chunk", async () => {
        expect(await countLinesStream(chunks("abc", [65, 0]))).toBe("binary")
    })
    it("ignores a NUL past the first 8 KB, as countLines does", async () => {
        const late = Buffer.concat([Buffer.alloc(9000, 97), Buffer.from([0])])
        expect(await countLinesStream(chunks(late as unknown as string))).toEqual(countLines(late))
    })
})

describe("mapLimit", () => {
    it("keeps order and never runs more than the limit at once", async () => {
        let running = 0
        let peak = 0
        const out = await mapLimit([5, 1, 4, 2, 3, 0, 6, 7, 8, 9], 3, async (n) => {
            running++
            peak = Math.max(peak, running)
            await new Promise((r) => setTimeout(r, n))
            running--
            return n * 2
        })
        expect(out).toEqual([10, 2, 8, 4, 6, 0, 12, 14, 16, 18])
        expect(peak).toBe(3)
    })
    it("handles an empty list", async () => {
        expect(await mapLimit([], 8, async (x) => x)).toEqual([])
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

    it("diffs against HEAD even when a tracked file is named HEAD", async () => {
        const repo = mkdtempSync(join(tmpdir(), "numstatH-"))
        const g = (...a: string[]): string =>
            execFileSync(bin!, ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" })
        try {
            g("init", "-q")
            writeFileSync(join(repo, "HEAD"), "ref\n")
            writeFileSync(join(repo, "a.ts"), "1\n2\n3\n")
            g("add", "-A")
            g("commit", "-qm", "init")
            writeFileSync(join(repo, "a.ts"), "1\nX\n3\n")
            const s = await changeStats(repo)
            // The empty-tree fallback would have said +3 and listed HEAD too.
            expect(s["a.ts"]).toEqual({ add: 1, del: 1 })
            expect(s["HEAD"]).toBeUndefined()
        } finally {
            rmSync(repo, { recursive: true, force: true })
        }
    })

    it("counts untracked files across the whole repo from a project in a subfolder", async () => {
        const repo = mkdtempSync(join(tmpdir(), "numstatS-"))
        try {
            execFileSync(bin!, ["init", "-q"], { cwd: repo })
            mkdirSync(join(repo, "app"))
            writeFileSync(join(repo, "app", "in.ts"), "1\n")
            writeFileSync(join(repo, "top.txt"), "1\n2\n")
            const s = await changeStats(join(repo, "app"))
            expect(s["app/in.ts"]).toEqual({ add: 1, del: 0 })
            expect(s["top.txt"]).toEqual({ add: 2, del: 0 })
        } finally {
            rmSync(repo, { recursive: true, force: true })
        }
    })

    it("throws outside a repo rather than reporting an empty count", async () => {
        const plain = mkdtempSync(join(tmpdir(), "numstatN-"))
        try {
            await expect(changeStats(plain)).rejects.toThrow()
        } finally {
            rmSync(plain, { recursive: true, force: true })
        }
    })
})

describe("countLines on larger buffers", () => {
    it("counts every newline, including adjacent and leading ones", () => {
        expect(countLines(Buffer.from("\n\n\na\n"))).toEqual({ add: 4, del: 0 })
        const big = Buffer.from("x\n".repeat(100_000))
        expect(countLines(big)).toEqual({ add: 100_000, del: 0 })
    })
})
