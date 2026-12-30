import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "fs"
import { join } from "path"

/**
 * A rejected IPC call's `message` is Electron's wrapper ("Error invoking remote
 * method 'fs:read': Error: ..."), so showing it raw puts plumbing in front of
 * the user. `ipcMessage` (shared/ipcError.ts) unwraps it. This holds the
 * renderer to that, so a seventh raw site cannot come back unnoticed.
 */
const ROOT = join(__dirname, "../src/renderer/src")
const RAW = /\((?:e|err|error)\s+as\s+Error\)\??\.message/

function files(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) return files(p)
        return /\.tsx?$/.test(n) ? [p] : []
    })
}

describe("renderer error text", () => {
    it("never shows a raw (e as Error).message - use ipcMessage", () => {
        const hits = files(ROOT).flatMap((f) =>
            readFileSync(f, "utf8")
                .split("\n")
                .flatMap((line, i) => (RAW.test(line) ? [`${f.slice(ROOT.length + 1)}:${i + 1}`] : []))
        )
        expect(hits).toEqual([])
    })
})
