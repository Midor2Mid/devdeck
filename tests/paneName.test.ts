import { describe, it, expect } from "vitest"
import { paneName, paneDetail, tabBaseLabel, baseName } from "../src/renderer/src/paneName"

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
