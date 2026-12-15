import { describe, it, expect } from "vitest"
import { buildTerms, findLeaks, redactLeaks } from "../src/main/ideasLeak"

describe("ideas leak check", () => {
    it("flags a client folder never registered in DevDeck", () => {
        const t = buildTerms({ projects: [], folders: ["LauChoySeng"] })
        expect(findLeaks("helps LauChoySeng reconcile", t)).toEqual(["lauchoyseng", "lau choy seng"])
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
        // The joined form is found squashed across the gaps too (security review).
        expect(findLeaks("for Lau Choy-Seng today", t)).toEqual(["lauchoyseng", "lau choy seng"])
        expect(findLeaks("LauChoySeng itself", t)).toEqual(["lauchoyseng", "lau choy seng"])
    })

    it("splits letter-to-digit transitions too", () => {
        const t = buildTerms({ projects: [], folders: ["Client2024"] })
        expect(t).toEqual(["client2024", "client 2024"])
        expect(findLeaks("Client 2024 invoice", t)).toEqual(["client2024", "client 2024"])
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

    // ---- Security review (Task 11): briefs that spelled a private name in a
    // form the matcher did not see. Each of these returned [] before the fix.
    describe("bypass attempts", () => {
        // folderTerms lowercases folder tokens, so an unregistered client folder
        // "C--work-AcmeCorp" reaches the check as the single term "acmecorp".
        const acme = buildTerms({ projects: [], folders: ["acmecorp"] })

        it("a one-token folder name written as two words", () => {
            for (const brief of ["works on the Acme Corp billing portal", "acme-corp", "Acme.Corp", "ACME_CORP", "acme / corp"]) {
                expect(findLeaks(brief, acme), brief).toEqual(["acmecorp"])
            }
        })

        it("fullwidth and zero-width-split spellings", () => {
            expect(findLeaks("for ＡｃｍｅＣｏｒｐ today", acme)).toEqual(["acmecorp"])
            expect(findLeaks("for Acme\u200bCorp today", acme)).toEqual(["acmecorp"])
            expect(findLeaks("for Ac\u00adme Corp today", acme)).toEqual(["acmecorp"])
        })

        it("a phrase term written as one camelCase token", () => {
            const t = buildTerms({ projects: [], folders: ["lau choy seng"] })
            expect(findLeaks("the LauChoySeng invoices", t)).toEqual(["lau choy seng"])
        })

        it("the user's name run together", () => {
            const t = buildTerms({ projects: [], folders: [], userName: "Raymond Tran" })
            expect(findLeaks("as RaymondTran asked", t)).toContain("raymond tran")
        })

        it("accents: composed, decomposed and stripped spellings all match", () => {
            const t = buildTerms({ projects: [{ name: "Café Lumière", path: "D:/Clients/Café Lumière" }], folders: [] })
            expect(findLeaks("the cafe lumiere menu", t)).toContain("café lumière")
            expect(findLeaks("the Cafe\u0301 Lumie\u0300re menu", t)).toContain("café lumière")
        })

        it("a non-ASCII client name decoded from its mangled folder", () => {
            // Claude Code names the folder for D:\work\café-lumière "D--work-caf--lumi-re".
            const t = buildTerms({ projects: [], folders: ["lumi", "lumi re", "lumi-re"] })
            expect(findLeaks("menus for Café Lumière", t).length).toBeGreaterThan(0)
        })

        it("still word-bounded: no hit inside a longer word or across real words", () => {
            expect(findLeaks("acmecorporation and an acme of corporate", acme)).toEqual([])
            const cart = buildTerms({ projects: [{ name: "cart", path: "" }], folders: [] })
            expect(findLeaks("c art and cartography", cart)).toEqual([])
        })
    })

    // ---- Task 11c: redact and continue (user decision 2026-12-15).
    describe("redactLeaks", () => {
        it("replaces a phrase term across dashes and spaces, and every occurrence", () => {
            const t = buildTerms({ projects: [], folders: ["lau choy seng"] })
            const r = redactLeaks("Lau Choy-Seng invoices, then lau  choy_seng again", t)
            expect(r).toEqual({ text: "[name] invoices, then [name] again", redacted: 2, residual: false })
        })

        it("leaves non-matches alone, including the term inside a longer word", () => {
            const t = buildTerms({ projects: [{ name: "cart", path: "" }], folders: ["queue"] })
            expect(redactLeaks("cartography and a task queue", t)).toEqual({ text: "cartography and a task [name]", redacted: 1, residual: false })
            expect(redactLeaks("nothing private here", t)).toEqual({ text: "nothing private here", redacted: 0, residual: false })
        })

        it("replaces the email as a substring", () => {
            const t = buildTerms({ projects: [], folders: [], email: "pat@example.com" })
            expect(redactLeaks("mailed x-pat@example.com;", t)).toEqual({ text: "mailed x-[name];", redacted: 1, residual: false })
        })

        it("replaces the longest term first, so a phrase is not split by its own words", () => {
            const t = buildTerms({ projects: [], folders: [], userName: "Raymond Tran" })
            expect(redactLeaks("Raymond Tran and Raymond", t).text).toBe("[name] and [name]")
        })

        it("reports residual for a match only the squashed view sees", () => {
            const acme = buildTerms({ projects: [], folders: ["acmecorp"] })
            const r = redactLeaks("opens the Acme Corp portal", acme)
            expect(r.residual).toBe(true)
            expect(r.redacted).toBe(0)
        })

        it("no residual once every direct match is replaced", () => {
            const acme = buildTerms({ projects: [], folders: ["acmecorp"] })
            expect(redactLeaks("opens the AcmeCorp portal", acme)).toEqual({ text: "opens the [name] portal", redacted: 1, residual: false })
        })

        it("the placeholder word itself is never a term", () => {
            expect(buildTerms({ projects: [{ name: "name", path: "D:/name" }], folders: ["name"] })).toEqual([])
        })
    })
})
