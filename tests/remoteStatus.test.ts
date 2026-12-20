import { describe, it, expect } from "vitest"
import { remoteKeyStatus, remoteStatusWord, type RemoteKeyStatus } from "../src/shared/remoteStatus"
import { remoteSnapshot } from "../src/renderer/src/remoteSessions"
import { deckKeyStatusLabel, type DeckKeyStatus } from "../src/renderer/src/deck"
import { blockedWord } from "../src/renderer/src/declaredSignal"
import type { AnySession } from "../src/renderer/src/store"

const ALL: RemoteKeyStatus[] = ["working", "idle", "attention", "waiting", "not-running"]

describe("the phone's words are the desktop's words (B4)", () => {
    it("matches blockedWord for the blocked-on-you statuses and deckKeyStatusLabel for the rest", () => {
        for (const k of ALL) {
            const desktop = blockedWord(k as DeckKeyStatus, null) ?? deckKeyStatusLabel(k as DeckKeyStatus)
            expect(remoteStatusWord(k)).toBe(desktop)
        }
    })

    it("says 'not running' for a session with no process", () => {
        expect(remoteStatusWord("not-running")).toBe("not running")
    })
})

describe("remoteKeyStatus validates what the renderer sent", () => {
    it("takes the derived status when it is one it knows", () => {
        for (const k of ALL) expect(remoteKeyStatus({ status: "idle", keyStatus: k })).toBe(k)
    })

    it("falls back to the raw status, and never to a raw 'not-running'", () => {
        expect(remoteKeyStatus({ status: "waiting" })).toBe("waiting")
        expect(remoteKeyStatus({ status: "waiting", keyStatus: "bogus" })).toBe("waiting")
        // `status` is the raw axis; "not-running" is only ever derived.
        expect(remoteKeyStatus({ status: "not-running" })).toBe("idle")
    })

    it("turns anything else into idle, never caller text", () => {
        expect(remoteKeyStatus({})).toBe("idle")
        expect(remoteKeyStatus({ status: "x\" onclick=\"y", keyStatus: 7 })).toBe("idle")
    })
})

describe("remoteSnapshot runs the desktop's derivation", () => {
    const base: AnySession = {
        termId: "t",
        projectId: "p",
        projectName: "P",
        projectPath: "D:/p",
        tabName: "claude 1",
        sessionName: "claude 1",
        agentId: "claude",
        badge: "AI",
        isAgent: true,
        status: "idle"
    }
    const noExit = (): number | undefined => undefined

    it("a restored pane (held for resume) is not running, and keeps its raw status", () => {
        const [s] = remoteSnapshot([{ ...base, status: "idle" }], { t: "resume" }, noExit)
        expect(s.keyStatus).toBe("not-running")
        expect(s.status).toBe("idle")
    })

    it("an exited pane is not running even when its last status was attention", () => {
        const [s] = remoteSnapshot([{ ...base, status: "attention" }], {}, (id) => (id === "t" ? 1 : undefined))
        expect(s.keyStatus).toBe("not-running")
        expect(s.status).toBe("attention")
    })

    it("a live pane keeps its status", () => {
        for (const st of ["working", "idle", "attention", "waiting"] as const) {
            expect(remoteSnapshot([{ ...base, status: st }], {}, noExit)[0].keyStatus).toBe(st)
        }
    })
})
