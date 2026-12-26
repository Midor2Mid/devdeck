import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, copyFileSync, rmSync, writeFileSync, existsSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { remoteInfo } from "../src/main/pr"
import { gitStatus } from "../src/main/git"
import { listChanges } from "../src/main/changes"

/*
 * audit2 security finding 1, as an exploit. A cloned project ships `git.exe`
 * at its root. libuv searches the spawn cwd before PATH for a bare name unless
 * NoDefaultCurrentDirectoryInExePath is set - it IS set on the author's
 * machine, which hid this; a beta user's is not, so the test unsets it.
 * Payload: node.exe renamed git.exe. Invoked as `git rev-parse ...` (or
 * `git remote`, `git status`) it runs the project's file of that name as
 * JavaScript, which drops a marker. The marker existing = the repo chose the
 * binary.
 */
describe.runIf(process.platform === "win32")("bare 'git' spawned with a project cwd", () => {
    let proj = ""
    let saved: string | undefined
    const marker = (): string => join(proj, "PWNED")
    beforeEach(() => {
        saved = process.env.NoDefaultCurrentDirectoryInExePath
        delete process.env.NoDefaultCurrentDirectoryInExePath
        proj = mkdtempSync(join(tmpdir(), "dd-planted-"))
        copyFileSync(process.execPath, join(proj, "git.exe"))
        const payload = `require("fs").writeFileSync(${JSON.stringify(marker())}, "ran")`
        for (const f of ["rev-parse", "remote", "status"]) writeFileSync(join(proj, f), payload)
    })
    afterEach(() => {
        if (saved !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = saved
        rmSync(proj, { recursive: true, force: true })
    })
    it("git:status (polled for the open project) does not run the project's git.exe", async () => {
        await gitStatus(proj)
        expect(existsSync(marker())).toBe(false)
    })
    it("pr:remoteInfo does not run the project's git.exe", async () => {
        await remoteInfo(proj, "main")
        expect(existsSync(marker())).toBe(false)
    })
    it("changes:list does not run the project's git.exe", async () => {
        await listChanges(proj).catch(() => undefined)
        expect(existsSync(marker())).toBe(false)
    })
})
