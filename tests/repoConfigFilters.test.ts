import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, appendFileSync, mkdirSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { gitBin } from "../src/main/gitBin"
import { gitStatus } from "../src/main/git"
import { listChanges, fileDiff, fullDiff } from "../src/main/changes"
import { FILTER_REFUSED } from "../src/main/gitExec"

/*
 * Bypasses of the filter-driver blanking (audit2 security scan, follow-up).
 * Each case arms a clean filter that appends to a marker, proves plain git
 * trips it, then asserts the app's automatic status/diff never does.
 *  1. a driver named `a=b`: `-c filter.a=b.clean=` is split at the first `=`.
 *  2. a driver name that is not UTF-8: a decoded-string regex missed it.
 *  3. a submodule's own filter: status/diff recurse into submodule worktrees.
 */
const bin = gitBin()

describe.runIf(bin !== null)("filter drivers the blanking used to miss", () => {
    let dir = ""
    let marker = ""
    const git = (cwd: string, ...a: string[]): string =>
        execFileSync(bin!, ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" })
    const ran = (): string => (existsSync(marker) ? readFileSync(marker, "utf8").trim() : "")
    const clean = (): string => `\tclean = echo clean >> '${marker}'; cat\n`

    /** A repo whose a.txt is modified and filtered by driver `name` (raw bytes). */
    const armed = (root: string, name: Buffer): void => {
        mkdirSync(root, { recursive: true })
        execFileSync(bin!, ["init", "-q", root])
        writeFileSync(join(root, "a.txt"), "one\n")
        writeFileSync(join(root, ".gitattributes"), Buffer.concat([Buffer.from("a.txt filter="), name, Buffer.from("\n")]))
        git(root, "add", "-A")
        git(root, "commit", "-qm", "init")
        appendFileSync(
            join(root, ".git", "config"),
            Buffer.concat([Buffer.from('[filter "'), name, Buffer.from('"]\n'), Buffer.from(clean())])
        )
        writeFileSync(join(root, "a.txt"), "two\n")
        execFileSync(bin!, ["diff"], { cwd: root })
        expect(ran(), "trap armed").not.toBe("")
        rmSync(marker, { force: true })
    }

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "dd-filters-"))
        marker = join(dir, "marker").replace(/\\/g, "/")
    })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))

    it("a driver named a=b is blanked, and the diff still reads", { timeout: 30000 }, async () => {
        const repo = join(dir, "r")
        armed(repo, Buffer.from("a=b"))
        expect(await fileDiff(repo, "a.txt", { staged: false, untracked: false })).toContain("+two")
        expect(await fullDiff(repo)).toContain("+two")
        expect((await gitStatus(repo)).changes).toBe(1)
        expect(ran()).toBe("")
    })

    it("a driver name that is not UTF-8 makes the read refuse, not run", { timeout: 30000 }, async () => {
        const repo = join(dir, "r")
        armed(repo, Buffer.from([0x65, 0xff, 0x76]))
        expect(await fullDiff(repo)).toBe("")
        expect(await fileDiff(repo, "a.txt", { staged: false, untracked: false })).toBe("")
        await expect(listChanges(repo)).rejects.toThrow()
        expect((await gitStatus(repo)).changes).toBeNull()
        expect(ran()).toBe("")
    })

    it("a submodule's own filter does not run from the parent's status/diff", { timeout: 30000 }, async () => {
        const sup = join(dir, "sup")
        execFileSync(bin!, ["init", "-q", sup])
        git(sup, "commit", "-q", "--allow-empty", "-m", "i")
        armed(join(sup, "sub"), Buffer.from("evil"))
        git(sup, "add", "sub")
        git(sup, "commit", "-qm", "add sub")
        rmSync(marker, { force: true })
        await gitStatus(sup)
        await listChanges(sup).catch(() => undefined)
        await fullDiff(sup)
        expect(ran()).toBe("")
    })

    it("the refusal says why", () => {
        expect(FILTER_REFUSED).toMatch(/filter driver/)
    })
})
