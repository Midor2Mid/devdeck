import { describe, it, expect } from "vitest"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { g, tempRepo } from "./helpers/realGit"
import { removeConfirmedWorktree } from "../src/main/worktreeHousekeeping"
import { removeWorktreeFolder } from "../src/main/worktreeRemove"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { buildSync } from "esbuild"
import { removeTree } from "../src/main/removeTree"

// Starting Electron takes seconds when the machine is busy, and that start is
// what these tests are for, so the limit has to allow for it.
const ELECTRON_MS = 60_000

const target = (): string => {
    const t = mkdtempSync(join(tmpdir(), "dd-rt-target-"))
    writeFileSync(join(t, "precious.txt"), "keep")
    return t
}

/** A tree with a nested junction, a read-only file and a junction-to-junction chain. */
function fixture(): { base: string; t: string; mid: string } {
    const base = mkdtempSync(join(tmpdir(), "dd-rt-"))
    const t = target()
    const mid = mkdtempSync(join(tmpdir(), "dd-rt-mid-"))
    symlinkSync(t, join(mid, "inner"), "junction")
    mkdirSync(join(base, "a", "b"), { recursive: true })
    writeFileSync(join(base, "a", "ro.txt"), "x")
    chmodSync(join(base, "a", "ro.txt"), 0o444)
    symlinkSync(t, join(base, "a", "b", "nm"), "junction")
    symlinkSync(mid, join(base, "chain"), "junction")
    return { base, t, mid }
}

describe.runIf(process.platform === "win32")("removeTree never follows a link", () => {
    it("under the test runner's Node", () => {
        const { base, t, mid } = fixture()
        removeTree(base)
        expect(existsSync(base)).toBe(false)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
        expect(existsSync(join(mid, "inner"))).toBe(true)
    })

    /**
     * The one that matters: the Node the app actually ships. Node 24's rmSync
     * follows junctions while Node 22's does not, so a check under vitest's
     * Node alone proved nothing about the app - that gap shipped once already.
     * The module is bundled with esbuild and run by Electron as plain Node.
     */
    it("under Electron's own Node (the runtime that ships)", () => {
        const electron = require("electron") as unknown as string
        const out = bundle()
        const { base, t, mid } = fixture()
        const script = `
            const fs = require("fs"), path = require("path")
            const { removeTree } = require(${JSON.stringify(out)})
            removeTree(${JSON.stringify(base)})
            // And pin the trap itself: rmSync on this Node follows junctions.
            const b2 = fs.mkdtempSync(path.join(require("os").tmpdir(), "dd-rt-rm-"))
            const t2 = fs.mkdtempSync(path.join(require("os").tmpdir(), "dd-rt-rmt-"))
            fs.writeFileSync(path.join(t2, "p.txt"), "k")
            fs.symlinkSync(t2, path.join(b2, "nm"), "junction")
            fs.rmSync(b2, { recursive: true })
            console.log(JSON.stringify({ node: process.versions.node, rmSyncKeptTarget: fs.existsSync(path.join(t2, "p.txt")) }))
        `
        const r = spawnSync(electron, ["-e", script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8" })
        expect(r.status, r.stderr).toBe(0)
        expect(existsSync(base)).toBe(false)
        expect(existsSync(join(t, "precious.txt"))).toBe(true)
        expect(existsSync(join(mid, "inner"))).toBe(true)
        const info = JSON.parse(r.stdout.trim().split("\n").pop()!)
        // If a future Electron's rmSync stops following junctions this flips;
        // removeTree stays either way. Recorded so the reason is not forgotten.
        expect(typeof info.rmSyncKeptTarget).toBe("boolean")
    }, ELECTRON_MS)
})

let bundled = ""
/** Bundle removeTree for Electron's Node, once per run; returns the CJS path. */
function bundle(): string {
    if (bundled) return bundled
    const dir = mkdtempSync(join(tmpdir(), "dd-rt-bundle-"))
    const out = join(dir, "removeTree.cjs")
    buildSync({ entryPoints: [resolve(__dirname, "../src/main/removeTree.ts")], bundle: true, platform: "node", format: "cjs", outfile: out })
    bundled = out
    return out
}

/**
 * Hold a file open with no sharing from ANOTHER process - what an editor, the
 * indexer or an antivirus does. Resolves once the handle is held; the returned
 * function releases it. PowerShell, because Node opens files with delete
 * sharing and so cannot stand in for a real lock.
 */
async function lockFile(file: string): Promise<() => Promise<void>> {
    const ready = file + ".locked"
    const ps = spawn("powershell.exe", [
        "-NoProfile",
        "-Command",
        `$f=[IO.File]::Open('${file}','Open','Read','None'); Set-Content -Path '${ready}' -Value 1; ` +
            "[Console]::In.ReadLine() | Out-Null; $f.Close()"
    ])
    for (let i = 0; i < 150 && !existsSync(ready); i++) await new Promise((r) => setTimeout(r, 100))
    if (!existsSync(ready)) {
        ps.kill()
        throw new Error("the locking PowerShell never took the lock (antivirus?)")
    }
    return () =>
        new Promise((res) => {
            ps.once("exit", () => res())
            ps.stdin.write("go\n")
            ps.stdin.end()
        })
}

describe.runIf(process.platform === "win32")("a part-way failure leaves the worktree retryable", () => {
    it(
        "under Electron's Node: a locked file stops the delete with .git still in place; the retry finishes it",
        async () => {
            const d = tempRepo()
            writeFileSync(join(d, "zz.txt"), "tracked")
            g(d, "add", "zz.txt")
            g(d, "commit", "-q", "-m", "zz")
            const wt = d + ".wt"
            g(d, "worktree", "add", "-q", "-b", "feat", wt)
            // A real-world mix: an untracked file sorting after .git, and the locked one.
            writeFileSync(join(wt, "aa.txt"), "x")
            const release = await lockFile(join(wt, "zz.txt"))
            const out = bundle()
            const script = `
                const { removeTree } = require(${JSON.stringify(out)})
                let code = null
                try { removeTree(${JSON.stringify(wt)}, [".git"]) } catch (e) { code = e.code }
                console.log(JSON.stringify({ code }))
            `
            const r = spawnSync(require("electron") as unknown as string, ["-e", script], {
                env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
                encoding: "utf8"
            })
            await release()
            expect(r.status, r.stderr).toBe(0)
            expect(JSON.parse(r.stdout.trim().split("\n").pop()!).code).toMatch(/EBUSY|EPERM/)
            // The pointer survived, so git still knows the worktree and can read it.
            expect(existsSync(join(wt, ".git"))).toBe(true)
            expect(g(d, "worktree", "list", "--porcelain")).not.toMatch(/prunable/)
            expect(() => g(wt, "status", "--porcelain")).not.toThrow()
            // And the app's retry works: the tree is now dirty (zz.txt's parts
            // gone or kept), so the confirmed door finishes it.
            const retry = await removeConfirmedWorktree(d, wt, () => [], async () => true, (repo, p, o) =>
                removeWorktreeFolder(repo, p, o)
            )
            expect(retry).toEqual({ ok: true })
            expect(existsSync(wt)).toBe(false)
            expect(g(d, "worktree", "list")).not.toMatch(/\.wt/)
        },
        ELECTRON_MS
    )
})
