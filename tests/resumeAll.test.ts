import { describe, it, expect, beforeEach, vi } from "vitest"
import { useStore } from "../src/renderer/src/store"
import { leaf } from "../src/renderer/src/layout"
import {
    heldPanes,
    bulkVerb,
    continueCommand,
    resumeAll,
    resumeAllMessage,
    startAll,
    startAllMessage
} from "../src/renderer/src/resumeAll"
import { stubApi } from "./helpers/stubApi"
import type { Project } from "../src/preload/index"

/**
 * Resume all (item 16c): one click for the restored panes whose conversation
 * the planner can NAME; an ambiguous hold keeps its card, because batching a
 * guess is still a guess.
 */

const P = (id: string): Project => ({ id, name: id, path: "D:/" + id, addedAt: 0 })
let created: { id: string; initialCommand?: string }[] = []
let listing: Record<string, { sessionId: string }[] | null> = {}

function setup(panes: { id: string; cwd?: string }[]): void {
    useStore.setState({
        projects: [P("a")],
        activeId: "a",
        tabsByProject: { a: panes.map((p, i) => ({ id: "t" + i, name: "claude " + i, root: leaf(p.id) })) },
        termAgents: Object.fromEntries(panes.map((p) => [p.id, "claude"])),
        termCwd: Object.fromEntries(panes.filter((p) => p.cwd).map((p) => [p.id, p.cwd as string])),
        paneHold: Object.fromEntries(panes.map((p) => [p.id, "resume" as const])),
        resumedThisRun: {}
    })
}

beforeEach(() => {
    created = []
    listing = {}
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    stubApi({
        projects: { setActive: async () => undefined },
        workspace: { save: () => undefined },
        settings: { save: () => undefined },
        pty: { create: (o) => void created.push(o) },
        agentSessions: { all: async () => ({}), forget: () => undefined },
        transcripts: { list: async (cwd: string) => (cwd in listing ? listing[cwd] : []) }
    })
})

describe("heldPanes", () => {
    it("lists only agent panes held for resume", () => {
        const tabs = [
            { id: "t1", name: "x", root: leaf("a1") },
            { id: "t2", name: "y", root: leaf("s1") },
            { id: "t3", name: "z", root: leaf("a2") }
        ]
        expect(
            heldPanes(tabs, { a1: "resume", a2: "restart", s1: "resume" }, { a1: "claude", a2: "claude", s1: "shell" })
        ).toEqual(["a1"])
    })
})

describe("resumeAllMessage", () => {
    it("names each count only when it is not zero", () => {
        expect(resumeAllMessage({ resumed: 2, asked: 0, nothing: 0, unreadable: 0 })).toBe("Resumed 2 sessions.")
        expect(resumeAllMessage({ resumed: 1, asked: 1, nothing: 0, unreadable: 0 })).toBe(
            "Resumed 1 session. 1 needs you to choose a conversation; its pane shows the choice."
        )
        expect(resumeAllMessage({ resumed: 0, asked: 0, nothing: 0, unreadable: 2 })).toBe("2 couldn't be resumed from here; their panes still offer the choice.")
        expect(resumeAllMessage({ resumed: 0, asked: 0, nothing: 0, unreadable: 0 })).toBe(
            "Nothing was waiting to resume."
        )
        expect(resumeAllMessage({ resumed: 0, asked: 0, nothing: 2, unreadable: 0 })).toBe(
            "2 have nothing to resume; their panes offer Start."
        )
    })
})

describe("resumeAll", () => {
    it("resumes each pane that is the sole claimant of its directory, by id", async () => {
        setup([
            { id: "p1", cwd: "D:/a/wt1" },
            { id: "p2", cwd: "D:/a/wt2" }
        ])
        listing = { "D:/a/wt1": [{ sessionId: "s1" }], "D:/a/wt2": [{ sessionId: "s2" }] }
        const r = await resumeAll("a")
        expect(r).toEqual({ resumed: 2, asked: 0, nothing: 0, unreadable: 0 })
        expect(created.map((c) => [c.id, c.initialCommand])).toEqual([
            ["p1", "claude --resume s1"],
            ["p2", "claude --resume s2"]
        ])
        expect(useStore.getState().paneHold).toEqual({})
        expect(useStore.getState().resumedThisRun).toEqual({ p1: "s1", p2: "s2" })
    })

    it("leaves two panes sharing a directory to their cards", async () => {
        // Neither can be proven to own the newest conversation.
        setup([{ id: "p1" }, { id: "p2" }])
        listing = { "D:/a": [{ sessionId: "s1" }, { sessionId: "s0" }] }
        const r = await resumeAll("a")
        expect(r).toEqual({ resumed: 0, asked: 2, nothing: 0, unreadable: 0 })
        expect(created).toEqual([])
        expect(Object.keys(useStore.getState().paneHold).sort()).toEqual(["p1", "p2"])
    })

    it("counts an unreadable transcript folder as unreadable, and changes nothing", async () => {
        setup([{ id: "p1", cwd: "D:/a/wt1" }])
        listing = { "D:/a/wt1": null }
        const r = await resumeAll("a")
        expect(r).toEqual({ resumed: 0, asked: 0, nothing: 0, unreadable: 1 })
        expect(useStore.getState().paneHold.p1).toBe("resume")
    })

    it("skips a pane that was answered meanwhile", async () => {
        setup([{ id: "p1", cwd: "D:/a/wt1" }])
        listing = { "D:/a/wt1": [{ sessionId: "s1" }] }
        useStore.setState({ paneHold: {} })
        expect(await resumeAll("a")).toEqual({ resumed: 0, asked: 0, nothing: 0, unreadable: 0 })
        expect(created).toEqual([])
    })
})

describe("resumeAll with no conversation to resume", () => {
    it("counts it as nothing to resume, not as a choice", async () => {
        setup([{ id: "p1", cwd: "D:/a/wt1" }])
        listing = { "D:/a/wt1": [] }
        expect(await resumeAll("a")).toEqual({ resumed: 0, asked: 0, nothing: 1, unreadable: 0 })
    })
})

describe("resumeAll when no process can be started off screen", () => {
    it("does not claim the conversation or release the hold", async () => {
        const { useSettings } = await import("../src/renderer/src/settings")
        const before = useSettings.getState().terminal
        useSettings.setState({ terminal: { ...before, shell: "custom", customShellPath: "" } })
        try {
            setup([{ id: "p1", cwd: "D:/a/wt1" }])
            listing = { "D:/a/wt1": [{ sessionId: "s1" }] }
            expect(await resumeAll("a")).toEqual({ resumed: 0, asked: 0, nothing: 0, unreadable: 1 })
            expect(useStore.getState().paneHold.p1).toBe("resume")
            expect(useStore.getState().resumedThisRun).toEqual({})
            expect(created).toEqual([])
        } finally {
            useSettings.setState({ terminal: before })
        }
    })
})

describe("bulkVerb (what the bulk button over held panes may promise)", () => {
    const presets: Record<string, { resumeArgs?: string; resumeIdArgs?: string }> = {
        claude: { resumeArgs: "--continue", resumeIdArgs: "--resume {id}" },
        fake: { resumeArgs: "", resumeIdArgs: "" }
    }
    const of = (id: string) => presets[id]

    it("says Start when no held pane's agent can resume", () => {
        expect(bulkVerb(["a", "b"], { a: "fake", b: "fake" }, of)).toBe("Start")
    })

    it("says Resume when any can", () => {
        expect(bulkVerb(["a", "b"], { a: "fake", b: "claude" }, of)).toBe("Resume")
    })
})

describe("startAll (the bulk button when no held agent can resume)", () => {
    it("starts every held pane with its preset's own command and releases the hold", async () => {
        const { useSettings } = await import("../src/renderer/src/settings")
        const before = useSettings.getState().agents
        const claude = before.find((a) => a.id === "claude")!
        useSettings.setState({
            agents: [...before, { ...claude, id: "fake", name: "Fake", command: "powershell -NoLogo", resumeArgs: "", resumeIdArgs: "" }]
        })
        try {
            setup([{ id: "p1" }, { id: "p2" }])
            useStore.setState({ termAgents: { p1: "fake", p2: "fake" } })
            // The old route: resumeAll holds every one as no-support and starts nothing.
            expect(await resumeAll("a")).toEqual({ resumed: 0, asked: 0, nothing: 2, unreadable: 0 })
            expect(created).toEqual([])
            expect(await startAll("a")).toEqual({ started: 2, failed: 0 })
            expect(created.map((c) => [c.id, c.initialCommand])).toEqual([
                ["p1", "powershell -NoLogo"],
                ["p2", "powershell -NoLogo"]
            ])
            expect(useStore.getState().paneHold).toEqual({})
        } finally {
            useSettings.setState({ agents: before })
        }
    })

    it("keeps the card of a pane whose agent preset is gone", async () => {
        setup([{ id: "p1" }])
        useStore.setState({ termAgents: { p1: "no-such-agent" } })
        expect(await startAll("a")).toEqual({ started: 0, failed: 1 })
        expect(created).toEqual([])
        expect(useStore.getState().paneHold.p1).toBe("resume")
    })

    it("says what happened in words", () => {
        expect(startAllMessage({ started: 3, failed: 0 })).toBe("Started 3 sessions.")
        expect(startAllMessage({ started: 1, failed: 1 })).toBe(
            "Started 1 session. 1 couldn't be started from here; its pane still offers Start."
        )
        expect(startAllMessage({ started: 0, failed: 0 })).toBe("Nothing was waiting to start.")
    })
})

describe("Resume all for an agent with a continuation flag but no resume-by-id", () => {
    // bulkVerb says "Resume" for it (resumeArgs), and resumeAll's plan holds
    // it as no-support: the button said Resume all and started nothing.
    async function withContinueOnly(run: () => Promise<void>): Promise<void> {
        const { useSettings } = await import("../src/renderer/src/settings")
        const before = useSettings.getState().agents
        const claude = before.find((a) => a.id === "claude")!
        useSettings.setState({
            agents: [...before, { ...claude, id: "fakec", name: "FakeC", command: "fakec", resumeArgs: "--continue", resumeIdArgs: "" }]
        })
        try {
            await run()
        } finally {
            useSettings.setState({ agents: before })
        }
    }

    it("the button says Resume, and the click continues each pane as its own Resume does", async () => {
        await withContinueOnly(async () => {
            setup([
                { id: "p1", cwd: "D:/a/wt1" },
                { id: "p2", cwd: "D:/a/wt2" }
            ])
            useStore.setState({ termAgents: { p1: "fakec", p2: "fakec" } })
            expect(bulkVerb(["p1", "p2"], { p1: "fakec", p2: "fakec" }, () => ({ resumeArgs: "--continue" }))).toBe("Resume")
            expect(await resumeAll("a")).toEqual({ resumed: 2, asked: 0, nothing: 0, unreadable: 0 })
            expect(created.map((c) => [c.id, c.initialCommand])).toEqual([
                ["p1", "fakec --continue"],
                ["p2", "fakec --continue"]
            ])
            expect(useStore.getState().paneHold).toEqual({})
        })
    })

    it("continues only one pane per directory: a second would reattach to the same conversation", async () => {
        await withContinueOnly(async () => {
            setup([{ id: "p1" }, { id: "p2" }])
            useStore.setState({ termAgents: { p1: "fakec", p2: "fakec" } })
            expect(await resumeAll("a")).toEqual({ resumed: 1, asked: 1, nothing: 0, unreadable: 0 })
            expect(created.map((c) => c.id)).toEqual(["p1"])
            expect(useStore.getState().paneHold).toEqual({ p2: "resume" })
        })
    })

    it("continueCommand is the card's Resume command, or nothing without a flag", () => {
        expect(continueCommand({ command: "codex", resumeArgs: "resume" })).toBe("codex resume")
        expect(continueCommand({ command: "gemini", resumeArgs: "" })).toBeUndefined()
        expect(continueCommand(undefined)).toBeUndefined()
    })
})
