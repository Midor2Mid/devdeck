import { describe, it, expect, beforeEach } from "vitest"
import { useStore } from "../src/renderer/src/store"
import type { AnySession } from "../src/renderer/src/store"
import { useSettings } from "../src/renderer/src/settings"
import { conversationOf, sessionContextMenu } from "../src/renderer/src/sessionMenu"
import { programOf } from "../src/renderer/src/probeView"

const ID = "3f2a9c1e-1111-4222-8333-944445555666"

describe("conversationOf", () => {
    it("prefers the hook binding for this agent and directory", () => {
        const b = { t1: { cliSessionId: ID, cwd: "C:/p", agentId: "claude" } }
        expect(conversationOf("t1", "claude", "C:/p", b, { t1: "older" })).toBe(ID)
    })

    it("ignores a binding for another agent or directory, falling back to this run's resume", () => {
        const other = { t1: { cliSessionId: ID, cwd: "C:/other", agentId: "claude" } }
        expect(conversationOf("t1", "claude", "C:/p", other, { t1: "resumed" })).toBe("resumed")
        const codex = { t1: { cliSessionId: ID, cwd: "C:/p", agentId: "codex" } }
        expect(conversationOf("t1", "claude", "C:/p", codex, {})).toBeUndefined()
    })
})

describe("sessionContextMenu", () => {
    const session: AnySession = {
        termId: "t1",
        projectId: "p1",
        projectName: "demo",
        projectPath: "C:/p",
        tabName: "Claude 1",
        sessionName: "Claude 1",
        agentId: "claude",
        badge: "CLAUDE",
        isAgent: true,
        status: "idle"
    }

    beforeEach(() => {
        useStore.setState({ paneHold: {} })
        useSettings.setState({
            agents: [
                {
                    ...useSettings.getState().agents.find((a) => a.id === "claude")!,
                    id: "claude",
                    name: "Claude",
                    resumeIdArgs: "--resume {id}"
                }
            ]
        })
    })

    const labels = (items: ReturnType<typeof sessionContextMenu>): (string | undefined)[] =>
        items.filter((i) => !i.separator).map((i) => i.label)

    it("lists the session verbs, Close last and marked as danger", () => {
        const items = sessionContextMenu(session)
        expect(labels(items)).toEqual([
            "Go to session",
            "Rename…",
            "New Claude session in a worktree…",
            "Copy resume command",
            "Close"
        ])
        expect(items[items.length - 1].danger).toBe(true)
    })

    it("offers Restart only for a session held for restart", () => {
        useStore.setState({ paneHold: { t1: "restart" } })
        expect(labels(sessionContextMenu(session))).toContain("Restart")
        useStore.setState({ paneHold: { t1: "resume" } })
        expect(labels(sessionContextMenu(session))).not.toContain("Restart")
    })

    it("disables Copy resume command for a preset with no resume-by-id args", () => {
        useSettings.setState({
            agents: useSettings.getState().agents.map((a) => ({ ...a, resumeIdArgs: "" }))
        })
        const copy = sessionContextMenu(session).find((i) => i.label?.startsWith("Copy resume command"))
        expect(copy?.disabled).toBe(true)
        expect(copy?.label).toBe("Copy resume command (not set for Claude)")
    })

    it("disables it too for a template with no {id} slot", () => {
        useSettings.setState({
            agents: useSettings.getState().agents.map((a) => ({ ...a, resumeIdArgs: "--resume" }))
        })
        const copy = sessionContextMenu(session).find((i) => i.label?.startsWith("Copy resume command"))
        expect(copy?.disabled).toBe(true)
    })
})

describe("programOf", () => {
    it("names the program a launch command starts, quoted paths included", () => {
        expect(programOf("claude --continue")).toBe("claude")
        expect(programOf('"C:\\Program Files\\x\\x.exe" --flag')).toBe("C:\\Program Files\\x\\x.exe")
        expect(programOf("  ")).toBe("")
    })
})
