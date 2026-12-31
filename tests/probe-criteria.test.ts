import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtempSync, writeFileSync, realpathSync } from "fs"
import { tmpdir } from "os"
import { dirname, join } from "path"

import { probeCommand } from "../src/main/which"
import {
    invalidateShellEnv,
    probe,
    type HydrationCommand,
    type RunShell
} from "../src/main/shellPath"
import type { ProbeRequest } from "../src/shared/probe"

/**
 * The two acceptance criteria the suite proves only indirectly, written as the
 * criteria state them (po, 2026-09-03, criteria 1 and 5).
 *
 * Criterion 1 is the load-bearing one: a `found`/`missing` answer must come from
 * the PATH a *pane* will have, never from main's own `process.env.PATH`. Both
 * directions are asserted, each against a main PATH the spec sets itself. They
 * used to walk the real one: about 60 folders on a developer's machine and over
 * a thousand stats, which on a busy machine outlasted the probe's own 8 s budget
 * and came back `unknown`, however often it was asked again.
 */

/**
 * A temp directory, canonicalised.
 *
 * `mkdtempSync` under `tmpdir()` returns the 8.3 SHORT form on a Windows CI
 * runner - `C:\Users\RUNNER~1\...` - while the PATH walk resolves the long
 * one, `C:\Users\runneradmin\...`. Comparing the two fails on the runner and
 * passes on any machine whose user name is short enough to have no 8.3 alias,
 * which is why this only ever broke in CI.
 */
function tempDir(prefix: string): string {
    return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
}

/** A hydration stub that answers with exactly `path`, parsing the real markers. */
function shellWith(path: string): RunShell {
    return async (cmd: HydrationCommand) => {
        const script = cmd.file.toLowerCase().endsWith("powershell.exe")
            ? Buffer.from(cmd.args[cmd.args.length - 1], "base64").toString("utf16le")
            : cmd.args[2]
        const [begin] = /DDPATHBEGIN-[0-9A-F]+/.exec(script) ?? []
        const [mid] = /DDPATHMID-[0-9A-F]+/.exec(script) ?? []
        const [end] = /DDPATHEND-[0-9A-F]+/.exec(script) ?? []
        return `${begin}\n${path}\n${mid}\n.COM;.EXE;.BAT;.CMD\n${end}\n`
    }
}

const WIN = process.platform === "win32"
const TOOL = "qa-probe-tool"

/** A folder holding a runnable TOOL. */
function dirWithTool(prefix: string): string {
    const dir = tempDir(prefix)
    writeFileSync(join(dir, TOOL + (WIN ? ".cmd" : "")), "shim")
    if (!WIN) require("fs").chmodSync(join(dir, TOOL), 0o755)
    return dir
}

describe("criterion 1 - the answer comes from the shell's PATH, not main's", () => {
    beforeEach(() => invalidateShellEnv())
    afterEach(() => vi.unstubAllEnvs())

    /** What main's own PATH answers, read the way a wrong probe would read it. */
    const onMainPath = async (): Promise<string> =>
        (await probeCommand(TOOL, { path: process.env.PATH ?? null })).state

    it("finds a binary that exists only on the hydrated PATH", async () => {
        const dir = dirWithTool("qa-shellpath-")
        vi.stubEnv("PATH", tempDir("qa-mainpath-"))
        expect(await onMainPath(), "precondition: main's PATH does not have it").toBe("missing")

        const rep = await probe(
            [{ id: "t", command: TOOL, runMode: "agent" }] as ProbeRequest[],
            false,
            shellWith(dir)
        )
        expect(rep.pathHydrated).toBe(true)
        expect(rep.results.t.state).toBe("found")
        expect(dirname(rep.results.t.resolved ?? "")).toBe(dir)
    })

    it("reports missing for a binary main's PATH has and the hydrated PATH does not", async () => {
        vi.stubEnv("PATH", dirWithTool("qa-mainpath-"))
        expect(await onMainPath(), "precondition: main's PATH has it").toBe("found")

        const rep = await probe(
            [{ id: "t", command: TOOL, runMode: "agent" }] as ProbeRequest[],
            false,
            shellWith(tempDir("qa-emptypath-"))
        )
        expect(rep.pathHydrated).toBe(true)
        // If the walk ever consulted process.env.PATH this would be `found`.
        expect(rep.results.t.state).toBe("missing")
        expect(rep.results.t.resolved).toBeUndefined()
    })
})

describe("criterion 5 - hydration spawns once, never once per preset", () => {
    beforeEach(() => invalidateShellEnv())

    it("spawns the same number of times for 1 preset and for 40", async () => {
        const dir = mkdtempSync(join(tmpdir(), "qa-spawn-"))
        const one = vi.fn(shellWith(dir))
        await probe([{ id: "a", command: "claude", runMode: "agent" }], false, one)
        expect(one).toHaveBeenCalledTimes(1)

        invalidateShellEnv()
        const many = vi.fn(shellWith(dir))
        const requests: ProbeRequest[] = Array.from({ length: 40 }, (_v, i) => ({
            id: `p${i}`,
            command: `tool-${i}`,
            runMode: "agent"
        }))
        const rep = await probe(requests, false, many)
        expect(Object.keys(rep.results).length).toBe(40)
        expect(many).toHaveBeenCalledTimes(1)
    })

    it("spawns nothing at all on a second call in the same process", async () => {
        const dir = mkdtempSync(join(tmpdir(), "qa-spawn2-"))
        const run = vi.fn(shellWith(dir))
        await probe([{ id: "a", command: "claude", runMode: "agent" }], false, run)
        await probe([{ id: "a", command: "claude", runMode: "agent" }], false, run)
        await probe([{ id: "a", command: "claude", runMode: "agent" }], false, run)
        expect(run).toHaveBeenCalledTimes(1)
    })
})

describe("criterion 6 - only a found result carries a path", () => {
    it("attaches an absolute path to found and nothing to missing or unknown", async () => {
        const dir = tempDir("qa-resolved-")
        writeFileSync(join(dir, "claude" + (WIN ? ".cmd" : "")), "shim")
        if (!WIN) require("fs").chmodSync(join(dir, "claude"), 0o755)

        const found = await probeCommand("claude", { path: dir })
        expect(found.state).toBe("found")
        expect(found.resolved && found.resolved.startsWith(dir)).toBe(true)

        const missing = await probeCommand("nosuch-qa-tool", { path: dir })
        expect(missing.state).toBe("missing")
        expect(missing.resolved).toBeUndefined()

        const unknown = await probeCommand("claude", { path: null })
        expect(unknown.state).toBe("unknown")
        expect(unknown.resolved).toBeUndefined()
    })
})
