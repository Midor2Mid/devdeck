import { describe, it, expect } from "vitest"
import { buildTerms, findLeaks } from "../src/main/ideasLeak"

describe("ideas leak check", () => {
    it("flags a client folder never registered in DevDeck", () => {
        const t = buildTerms({ projects: [], folders: ["LauChoySeng"] })
        expect(findLeaks("helps LauChoySeng reconcile", t)).toEqual(["lauchoyseng"])
    })

    it("allows DevDeck itself", () => {
        const t = buildTerms({ projects: [{ name: "devdeck", path: "D:/x/devdeck" }], folders: [] })
        expect(findLeaks("DevDeck panes", t)).toEqual([])
    })

    it("ignores generic and short names", () => {
        const t = buildTerms({ projects: [{ name: "api", path: "D:/api" }], folders: ["web"] })
        expect(findLeaks("the api server app", t)).toEqual([])
    })

    it("matches whole words only", () => {
        const t = buildTerms({ projects: [{ name: "cart", path: "" }], folders: [] })
        expect(findLeaks("cartography", t)).toEqual([])
    })

    it("matches the email anywhere, as a substring", () => {
        const t = buildTerms({ projects: [], folders: [], email: "Ray.Tran@Example.com" })
        expect(t).toEqual(["ray.tran@example.com"])
        expect(findLeaks("mailed ray.tran@example.com, thanks", t)).toEqual(["ray.tran@example.com"])
        expect(findLeaks("x-RAY.TRAN@example.com;", t)).toEqual(["ray.tran@example.com"])
    })

    it("matches a phrase term across dashes, underscores and double spaces", () => {
        const t = buildTerms({ projects: [], folders: ["lau choy seng", "lau-choy-seng"] })
        expect(t).toEqual(["lau choy seng", "lau-choy-seng"])
        expect(findLeaks("Lau  Choy-Seng invoice", t)).toEqual(["lau choy seng", "lau-choy-seng"])
        expect(findLeaks("lau_choy seng", t)).toEqual(["lau choy seng", "lau-choy-seng"])
        expect(findLeaks("xlau-choy-sengx", t)).toEqual([])
    })

    it("treats a backslash Windows path as segments and drops generic segments", () => {
        const t = buildTerms({
            projects: [{ name: "Ledger", path: "C:\\Users\\ray\\Clients\\Initech" }],
            folders: []
        })
        expect(t).toEqual(["ledger", "initech"])
        expect(findLeaks("Initech and Ledger", t)).toEqual(["initech", "ledger"])
        expect(findLeaks("clients users", t)).toEqual([])
    })

    it("keeps the full last segment of a path with spaces", () => {
        const t = buildTerms({ projects: [{ name: "x", path: "D:\\Personal Projects\\Acme Ledger" }], folders: [] })
        expect(findLeaks("Acme Ledger bug", t)).toEqual(["acme ledger"])
    })

    it("adds the user's name in full and by word", () => {
        const t = buildTerms({ projects: [], folders: [], userName: "Raymond Tran" })
        expect(t).toEqual(["raymond tran", "raymond", "tran"])
        expect(findLeaks("Raymond wrote it", t)).toEqual(["raymond"])
    })

    it("adds the split phrase for a camelCase folder and keeps the joined form", () => {
        const t = buildTerms({ projects: [], folders: ["LauChoySeng"] })
        expect(t).toEqual(["lauchoyseng", "lau choy seng"])
        expect(findLeaks("for Lau Choy-Seng today", t)).toEqual(["lau choy seng"])
        expect(findLeaks("LauChoySeng itself", t)).toEqual(["lauchoyseng"])
    })

    it("splits letter-to-digit transitions too", () => {
        const t = buildTerms({ projects: [], folders: ["Client2024"] })
        expect(t).toEqual(["client2024", "client 2024"])
        expect(findLeaks("Client 2024 invoice", t)).toEqual(["client 2024"])
    })

    it("skips an email that has no @", () => {
        expect(buildTerms({ projects: [], folders: [], email: "raytran" })).toEqual([])
        expect(findLeaks("raytran wrote this", buildTerms({ projects: [], folders: [], email: "raytran" }))).toEqual([])
    })

    it("matches regex metacharacters literally", () => {
        const t = buildTerms({ projects: [], folders: ["c++ tool"] })
        expect(findLeaks("uses c++ tool today", t)).toEqual(["c++ tool"])
        expect(findLeaks("uses cxx tool today", t)).toEqual([])
    })

    it("returns matches lowercased, deduped, in first-match order", () => {
        expect(findLeaks("beta then alpha then BETA", ["Alpha", "beta", "alpha"])).toEqual(["beta", "alpha"])
    })

    it("handles empty inputs", () => {
        expect(buildTerms({ projects: [], folders: [] })).toEqual([])
        expect(buildTerms({ projects: [{ name: "", path: "" }], folders: ["", "   "], userName: "", email: "" })).toEqual([])
        expect(findLeaks("", ["lauchoyseng"])).toEqual([])
        expect(findLeaks("some text", [])).toEqual([])
        expect(findLeaks("", [])).toEqual([])
        expect(findLeaks("some text", ["", "---"])).toEqual([])
    })
})
