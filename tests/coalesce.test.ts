import { describe, it, expect } from "vitest"
import { coalescePerKey } from "../src/main/coalesce"

/** A fn whose runs are released by hand, recording each start. */
function gated(): { fn: (k: string) => Promise<string>; starts: string[]; release: (i: number) => void } {
    const starts: string[] = []
    const opens: ((v: string) => void)[] = []
    const fn = (k: string): Promise<string> => {
        starts.push(k)
        const n = starts.length
        return new Promise((r) => opens.push(() => r(`${k}#${n}`)))
    }
    return { fn, starts, release: (i) => opens[i]("") }
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe("coalescePerKey", () => {
    it("calls during a run share one fresh run queued behind it, never the stale one", async () => {
        const g = gated()
        let t = 0
        const run = coalescePerKey(g.fn, { now: () => t })
        const a = run("repo")
        t = 1000
        const b = run("repo")
        const c = run("repo")
        expect(g.starts).toEqual(["repo"])
        g.release(0)
        expect(await a).toBe("repo#1")
        await tick()
        expect(g.starts).toEqual(["repo", "repo"])
        g.release(1)
        expect(await b).toBe("repo#2")
        expect(await c).toBe("repo#2")
    })

    it("calls within joinMs of a run's start share that run", async () => {
        const g = gated()
        let t = 0
        const run = coalescePerKey(g.fn, { joinMs: 50, now: () => t })
        const a = run("repo")
        t = 50
        const b = run("repo")
        expect(g.starts).toEqual(["repo"])
        g.release(0)
        expect(await a).toBe("repo#1")
        expect(await b).toBe("repo#1")
    })

    it("different keys never wait for each other", async () => {
        const g = gated()
        const run = coalescePerKey(g.fn)
        void run("a")
        const b = run("b")
        expect(g.starts).toEqual(["a", "b"])
        g.release(1)
        expect(await b).toBe("b#2")
    })

    it("a call after the run settled starts a new one", async () => {
        const g = gated()
        const run = coalescePerKey(g.fn)
        const a = run("k")
        g.release(0)
        await a
        const b = run("k")
        g.release(1)
        expect(await b).toBe("k#2")
    })

    it("a failure reaches its callers, frees the key, and the queued run still happens", async () => {
        let n = 0
        const run = coalescePerKey(
            async (k: string) => {
                n++
                if (n === 1) throw new Error("index.lock")
                return `${k}#${n}`
            },
            { joinMs: -1 }
        )
        const a = run("k")
        const b = run("k")
        await expect(a).rejects.toThrow("index.lock")
        expect(await b).toBe("k#2")
        expect(await run("k")).toBe("k#3")
    })
})
