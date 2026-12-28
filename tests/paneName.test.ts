import { describe, it, expect } from "vitest"
import { paneName, paneDetail, tabBaseLabel, baseName, sessionLabel, isLegacySplitName } from "../src/renderer/src/paneName"

const base = { tabName: "shell 1", index: 0, count: 2, projectPath: "C:\\code\\alpha" }

describe("paneName", () => {
    it("a pane alone in its tab is the tab's name, renamed or not", () => {
        expect(paneName({ ...base, count: 1, command: "npm run dev" })).toBe("shell 1")
        expect(paneName({ ...base, count: 1, tabName: "my server" })).toBe("my server")
    })
    it("names split panes by what they run, most specific first", () => {
        expect(paneName({ ...base, agentName: "Claude", command: "claude" })).toBe("shell 1 · Claude 1")
        expect(paneName({ ...base, index: 1, command: "npm run dev" })).toBe("shell 1 · npm run dev 2")
        expect(paneName({ ...base, cwd: "C:\\code\\alpha-wt\\feat-x" })).toBe("shell 1 · feat-x 1")
        expect(paneName({ ...base, shellLabel: "Git Bash" })).toBe("shell 1 · Git Bash 1")
    })
    it("never tells two identical plain shells apart by a shared name", () => {
        const a = paneName({ ...base, index: 0 })
        const b = paneName({ ...base, index: 1 })
        expect(a).toBe("shell 1 · pane 1")
        expect(b).toBe("shell 1 · pane 2")
        expect(a).not.toBe(b)
    })
    it("ignores a cwd that is the project root, whatever its spelling", () => {
        expect(paneDetail({ ...base, cwd: "c:/code/alpha/" })).toBeUndefined()
    })
    it("shortens a long command", () => {
        const d = paneDetail({ ...base, command: "npx some-very-long-tool --with --many --flags" })
        expect(d?.length).toBe(28)
        expect(d?.endsWith("\u2026")).toBe(true)
    })
})

describe("tabBaseLabel", () => {
    it("an explicit label wins, then the agent", () => {
        expect(tabBaseLabel({ label: "dev", agentName: "Claude" })).toBe("dev")
        expect(tabBaseLabel({ agentName: "Claude" })).toBe("claude")
    })
    it("a plain shell is named by its command or its non-root folder", () => {
        expect(tabBaseLabel({ command: "ssh me@box" })).toBe("ssh me@box")
        expect(tabBaseLabel({ cwd: "D:\\wt\\fix-bug", projectPath: "D:\\code\\app" })).toBe("fix-bug")
    })
    it("falls back to shell", () => {
        expect(tabBaseLabel({})).toBe("shell")
        expect(tabBaseLabel({ label: "  " })).toBe("shell")
        expect(tabBaseLabel({ cwd: "D:\\code\\app", projectPath: "D:\\code\\app" })).toBe("shell")
    })
})

describe("baseName", () => {
    it("handles both separators and a trailing one", () => {
        expect(baseName("C:\\a\\b\\")).toBe("b")
        expect(baseName("/a/b")).toBe("b")
    })
})

describe("sessionLabel", () => {
    const st = {
        termNames: {} as Record<string, string>,
        termAgents: { B: "claude" } as Record<string, string>,
        termInit: { C: "npm run dev" } as Record<string, string>,
        termCwd: {} as Record<string, string>,
        termShells: { D: "gitbash" } as Record<string, string>
    }
    const names = {
        agent: (id: string) => (id === "claude" ? "Claude" : undefined),
        shell: (kind: string) => (kind === "gitbash" ? "Git Bash" : undefined)
    }
    const split = { name: "shell 3", leaves: ["A", "B", "C", "D"] }

    it("is the pane header's name for every pane of a split", () => {
        expect(sessionLabel("A", split, "D:/p", st, names)).toBe("shell 3 · pane 1")
        expect(sessionLabel("B", split, "D:/p", st, names)).toBe("shell 3 · Claude 2")
        expect(sessionLabel("C", split, "D:/p", st, names)).toBe("shell 3 · npm run dev 3")
        expect(sessionLabel("D", split, "D:/p", st, names)).toBe("shell 3 · Git Bash 4")
    })

    it("ignores the pre-0.26 split auto-name but keeps a real one", () => {
        const legacy = { ...st, termNames: { A: "shell 3 (2)" } }
        expect(sessionLabel("A", split, "D:/p", legacy, names)).toBe("shell 3 · pane 1")
        const real = { ...st, termNames: { A: "api (2)" } }
        expect(sessionLabel("A", split, "D:/p", real, names)).toBe("api (2)")
        expect(isLegacySplitName("shell 3 (12)", "shell 3")).toBe(true)
        expect(isLegacySplitName("shell 3 (x)", "shell 3")).toBe(false)
        expect(isLegacySplitName("shell 3", "shell 3")).toBe(false)
    })

    it("is the tab's name for a lone pane", () => {
        expect(sessionLabel("A", { name: "shell 3", leaves: ["A"] }, "D:/p", st, names)).toBe("shell 3")
    })

    it("lets a name the user set win, and ignores a blank one", () => {
        expect(sessionLabel("A", split, "D:/p", { ...st, termNames: { A: "api" } }, names)).toBe("api")
        expect(sessionLabel("A", split, "D:/p", { ...st, termNames: { A: "  " } }, names)).toBe("shell 3 · pane 1")
    })

    it("falls back to the agent id when the preset is gone", () => {
        expect(sessionLabel("B", split, "D:/p", st, { ...names, agent: () => undefined })).toBe("shell 3 · claude 2")
    })
})
