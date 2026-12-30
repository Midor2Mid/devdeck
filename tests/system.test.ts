import { describe, it, expect } from "vitest"
import { PER_PID_MAX, parseDockerPs, parseNetstat, parseTasklist, processNames } from "../src/main/system"

describe("parseDockerPs", () => {
    it("parses name/status/ports tab-separated lines", () => {
        const out = parseDockerPs("web\tUp 2 hours\t0.0.0.0:8080->80/tcp\ndb\tUp 5 min\t")
        expect(out).toEqual([
            { name: "web", status: "Up 2 hours", ports: "0.0.0.0:8080->80/tcp" },
            { name: "db", status: "Up 5 min", ports: "" }
        ])
    })
    it("skips blank lines", () => {
        expect(parseDockerPs("\n\n")).toEqual([])
    })
})

describe("parseNetstat", () => {
    const sample = [
        "  TCP    0.0.0.0:8080     0.0.0.0:0      LISTENING       1234",
        "  TCP    0.0.0.0:135      0.0.0.0:0      LISTENING       900",
        "  TCP    [::]:8080        [::]:0         LISTENING       1234",
        "  TCP    127.0.0.1:5432   0.0.0.0:0      LISTENING       5678",
        "  TCP    0.0.0.0:9000     1.2.3.4:55     ESTABLISHED     999"
    ].join("\n")

    it("keeps LISTENING TCP ports, deduped by port, excludes non-listening", () => {
        expect(parseNetstat(sample)).toEqual([
            { port: 8080, pid: 1234 },
            { port: 135, pid: 900 },
            { port: 5432, pid: 5678 }
        ])
    })
})

describe("parseTasklist", () => {
    it("maps pid to image name from CSV rows", () => {
        const out = parseTasklist('"node.exe","8020","Console","1","45,000 K"\r\n"System","4","Services","0","100 K"\r\n')
        expect(out.get(8020)).toBe("node.exe")
        expect(out.get(4)).toBe("System")
    })
    it("skips lines that are not rows", () => {
        expect(parseTasklist("INFO: No tasks are running.\r\n").size).toBe(0)
    })
})

describe("processNames(pids)", () => {
    const ROWS: Record<number, string> = { 10: "cmd.exe", 11: "node.exe", 12: "claude.exe" }
    // A fake tasklist: a `PID eq n` filter answers that pid's row (or tasklist's
    // INFO line), no filter answers every row.
    const fake = (calls: string[][], fail?: number) => async (args: string[]): Promise<string | null> => {
        calls.push(args)
        const fi = args.indexOf("/FI")
        if (fi < 0) return Object.entries(ROWS).map(([pid, n]) => `"${n}","${pid}","Console","1","1 K"`).join("\r\n")
        const pid = Number(args[fi + 1].replace("PID eq ", ""))
        if (pid === fail) return null
        return ROWS[pid] ? `"${ROWS[pid]}","${pid}","Console","1","1 K"\r\n` : "INFO: No tasks are running which match the specified criteria.\r\n"
    }

    it("runs one filtered tasklist per distinct pid and names only those", async () => {
        const calls: string[][] = []
        const out = await processNames([11, 12, 11], fake(calls))
        expect(out).toEqual(new Map([[11, "node.exe"], [12, "claude.exe"]]))
        expect(calls.map((a) => a.slice(-2))).toEqual([["/FI", "PID eq 11"], ["/FI", "PID eq 12"]])
    })

    it("a pid with no row is simply absent (it exited)", async () => {
        expect(await processNames([11, 77], fake([]))).toEqual(new Map([[11, "node.exe"]]))
    })

    it("one failed or timed-out call makes the whole answer null, never a partial map", async () => {
        expect(await processNames([11, 12], fake([], 12))).toBeNull()
    })

    it("refuses anything but a positive integer pid before it reaches an argument", async () => {
        for (const bad of [0, -1, 1.5, NaN, Infinity, 2 ** 40, "11 or PID gt 0" as unknown as number]) {
            const calls: string[][] = []
            expect(await processNames([11, bad], fake(calls))).toBeNull()
            expect(calls).toEqual([])
        }
    })

    it("no pids asks nothing; past PER_PID_MAX one unfiltered call, still filtered to the pids", async () => {
        const none: string[][] = []
        expect(await processNames([], fake(none))).toEqual(new Map())
        expect(none).toEqual([])
        const calls: string[][] = []
        const many = Array.from({ length: PER_PID_MAX + 1 }, (_, i) => 11 + i)
        const out = await processNames(many, fake(calls))
        expect(calls).toEqual([["/FO", "CSV", "/NH"]])
        expect(out).toEqual(new Map([[11, "node.exe"], [12, "claude.exe"]]))
    })

    it("a row for a pid that was not asked about is dropped", async () => {
        const out = await processNames([11], async () => '"node.exe","11","C","1","1 K"\r\n"evil.exe","12","C","1","1 K"')
        expect(out).toEqual(new Map([[11, "node.exe"]]))
    })
})
