import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { gitBin } from "../src/main/gitBin"
import { gitStatus } from "../src/main/git"
import { listChanges, fileDiff, fullDiff } from "../src/main/changes"
import { remoteInfo } from "../src/main/pr"

/*
 * audit2 security (HIGH): a repository's own .git/config can name programs git
 * runs during a plain read - core.fsmonitor on every index refresh,
 * diff.external and diff.<driver>.textconv on diff, filter.<driver>.clean on
 * status/diff. A real repo is configured with all four, each appending its
 * name to a marker; the app's reads must leave the marker absent. Verified to
 * fire against unhardened git (2.46) before the fix.
 */
const bin = gitBin()

describe.runIf(bin !== null)("repository config cannot run programs during the app's git reads", () => {
    let dir = ""
    let repo = ""
    let marker = ""
    const git = (...a: string[]): string =>
        execFileSync(bin!, ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" })
    const ran = (): string => (existsSync(marker) ? readFileSync(marker, "utf8").trim() : "")

    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), "dd-repocfg-"))
        repo = join(dir, "r")
        marker = join(dir, "marker").replace(/\\/g, "/")
        execFileSync(bin!, ["init", "-q", repo])
        writeFileSync(join(repo, "a.txt"), "one\n")
        writeFileSync(join(repo, ".gitattributes"), "a.txt filter=evil diff=evil\n")
        git("add", "-A")
        git("commit", "-qm", "init")
        // Set after the commit so the commit itself does not trip them.
        git("config", "core.fsmonitor", `echo fsmonitor >> '${marker}'; false`)
        git("config", "filter.evil.clean", `echo clean >> '${marker}'; cat`)
        git("config", "diff.evil.textconv", `echo textconv >> '${marker}'; cat`)
        git("config", "diff.external", `echo external >> '${marker}'; true`)
        writeFileSync(join(repo, "a.txt"), "two\n")
        // Prove the trap is armed: plain git trips it.
        execFileSync(bin!, ["diff"], { cwd: repo })
        expect(ran()).not.toBe("")
    })
    afterAll(() => rmSync(dir, { recursive: true, force: true }))
    beforeEach(() => rmSync(marker, { force: true }))

    it("git:status", async () => {
        const s = await gitStatus(repo)
        expect(s.changes).toBe(1)
        expect(ran()).toBe("")
    })

    it("changes: list, per-file diff and full diff", async () => {
        expect((await listChanges(repo)).map((c) => c.path)).toContain("a.txt")
        expect(await fileDiff(repo, "a.txt", { staged: false, untracked: false })).toContain("+two")
        expect(await fullDiff(repo)).toContain("+two")
        expect(ran()).toBe("")
    })

    it("pr:remoteInfo", async () => {
        await remoteInfo(repo, "main")
        expect(ran()).toBe("")
    })
})
