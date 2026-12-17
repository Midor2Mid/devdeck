import { describe, it, expect } from "vitest"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { buildSync } from "esbuild"
import { removeTree } from "../src/main/removeTree"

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
        const dir = mkdtempSync(join(tmpdir(), "dd-rt-bundle-"))
        const out = join(dir, "removeTree.cjs")
        buildSync({ entryPoints: [resolve(__dirname, "../src/main/removeTree.ts")], bundle: true, platform: "node", format: "cjs", outfile: out })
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
    })
})
