import { describe, it, expect } from "vitest"
import { unreadByProject, unreadTotal, unreadLabel } from "../src/renderer/src/projectUnread"

// The other-project unread marker. The properties: the active project never
// counts, a visit clears what came before it, and zero is absent, not 0.

const PROJ: Record<string, string> = { t1: "a", t2: "b", t3: "b", t4: "c" }
const of = (id: string): string | undefined => PROJ[id]

describe("unreadByProject", () => {
    it("counts wants per project and leaves out the active one", () => {
        const wants = [
            ["t1", { since: 10 }],
            ["t2", { since: 10 }],
            ["t3", { since: 20 }]
        ] as const
        expect(unreadByProject(wants, of, "a", {})).toEqual({ b: 2 })
    })

    it("a visit clears wants that started before it, not after", () => {
        const wants = [
            ["t2", { since: 100 }],
            ["t3", { since: 300 }]
        ] as const
        expect(unreadByProject(wants, of, "a", { b: 200 })).toEqual({ b: 1 })
        expect(unreadByProject(wants, of, "a", { b: 300 })).toEqual({})
    })

    it("an unknown start counts only where you have never been", () => {
        const wants = [["t4", { since: 0 }]] as const
        expect(unreadByProject(wants, of, "a", {})).toEqual({ c: 1 })
        expect(unreadByProject(wants, of, "a", { c: 5 })).toEqual({})
    })

    it("ignores a want whose tab belongs to no known project", () => {
        expect(unreadByProject([["ghost", { since: 1 }]], of, null, {})).toEqual({})
    })

    it("with no active project every project can count", () => {
        expect(unreadByProject([["t1", { since: 1 }]], of, null, {})).toEqual({ a: 1 })
    })
})

describe("unreadTotal / unreadLabel", () => {
    it("sums, and is 0 for nothing", () => {
        expect(unreadTotal({ a: 1, b: 2 })).toBe(3)
        expect(unreadTotal({})).toBe(0)
    })

    it("says nothing at zero and agrees in number", () => {
        expect(unreadLabel(0, "others")).toBeNull()
        expect(unreadLabel(1, "others")).toBe("1 agent wants you in other projects")
        expect(unreadLabel(3, "others")).toBe("3 agents want you in other projects")
        expect(unreadLabel(2, "project")).toBe("2 agents want you, new since your last visit")
    })
})
