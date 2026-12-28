import { describe, it, expect } from "vitest"
import { plural } from "../src/renderer/src/plural"
import { deckGitNote } from "../src/renderer/src/deckGit"
import { paletteLaunches } from "../src/renderer/src/paletteLaunch"
import { splitPathTail } from "../src/renderer/src/pathEllipsis"
import type { AgentPreset } from "../src/renderer/src/settings"
import type { GitStatus } from "../src/preload/index"

describe("plural", () => {
    it("is singular at one and plural otherwise, including zero", () => {
        expect(plural(1, "project")).toBe("1 project")
        expect(plural(0, "project")).toBe("0 projects")
        expect(plural(4, "terminal")).toBe("4 terminals")
        expect(plural(2, "match", "matches")).toBe("2 matches")
    })
})

describe("deckGitNote", () => {
    const repo: GitStatus = { isRepo: true, branch: "main", changes: 0, upstream: "", ahead: 0, behind: 0 }
    it("says nothing where the branch shows, or with no folder to ask about", () => {
        expect(deckGitNote(repo, false, true)).toBeNull()
        expect(deckGitNote(null, false, false)).toBeNull()
    })
    it("tells a read still running from one that failed - not the same blank", () => {
        expect(deckGitNote(null, false, true)).toBe("reading git…")
        expect(deckGitNote(null, true, true)).toBe("couldn't read git")
    })
    it("tells a folder that is not a repo from a folder that is gone", () => {
        expect(deckGitNote({ ...repo, isRepo: false, branch: "", changes: 0 }, false, true)).toBe("not a git repository")
        expect(deckGitNote({ ...repo, isRepo: false, branch: "", changes: null }, false, true)).toBe("folder not found")
    })
    it("does not call a failed re-read of a non-repo a missing folder", () => {
        expect(deckGitNote({ ...repo, isRepo: false, branch: "", changes: null }, true, true)).toBe("couldn't read git")
    })
    it("does not call a repo with no commit yet 'not a git repository'", () => {
        expect(deckGitNote({ ...repo, isRepo: false, branch: "", changes: 0, unborn: true }, false, true)).toBe("no commits yet")
    })
})

describe("paletteLaunches", () => {
    const preset = (id: string, runMode: "agent" | "normal", command: string): AgentPreset =>
        ({ id, name: id[0].toUpperCase() + id.slice(1), command, runMode }) as AgentPreset
    const agents = [preset("claude", "agent", "claude"), preset("build", "normal", "npm run build"), preset("serve", "normal", "python -m http.server")]

    it("offers a script only when the project has it, and titles a command Run", () => {
        const withBuild = paletteLaunches(agents, { run: null, scripts: ["build"] }).map((l) => l.title)
        expect(withBuild).toEqual(["New Claude session", "Run Build", "Run Serve"])
        const without = paletteLaunches(agents, { run: null, scripts: ["dev"] }).map((l) => l.title)
        expect(without).toEqual(["New Claude session", "Run Serve"])
    })

    it("hides scripts while the scan runs and when there is no package.json, never an agent", () => {
        expect(paletteLaunches(agents, undefined).map((l) => l.preset.id)).toEqual(["claude", "serve"])
        expect(paletteLaunches(agents, { run: null, scripts: "absent" }).map((l) => l.preset.id)).toEqual(["claude", "serve"])
        // An unreadable folder is not evidence about its scripts.
        expect(paletteLaunches(agents, null).map((l) => l.kind)).toEqual(["agent", "command", "command"])
    })
})

describe("the palette path keeps its leaf whole", () => {
    it("splits the two-segment tail into the parent and the leaf", () => {
        const path = splitPathTail("C:\\Users\\Admin\\AppData\\Local\\Temp\\scratchpad\\ux2proj")
        expect(path.tail).toBe("scratchpad\\ux2proj")
        expect(splitPathTail(path.tail, 1)).toEqual({ head: "scratchpad\\", tail: "ux2proj" })
        // A one-segment tail is all leaf.
        expect(splitPathTail("ux2proj", 1)).toEqual({ head: "", tail: "ux2proj" })
    })
})
