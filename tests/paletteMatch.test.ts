import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import {
    matchTier,
    rankByTier,
    filterMatches,
    bestRowIndex,
    maxSubsequenceSpan,
    namePathTier,
    TIER_EXACT,
    TIER_PREFIX,
    TIER_WORD_START,
    TIER_SUBSTRING,
    TIER_SKELETON,
    TIER_SUBSEQUENCE
} from "../src/renderer/src/paletteMatch"
import { paletteSettingRows, rankSettingRows } from "../src/renderer/src/settingsPalette"

// The palette's static command titles, in the order CommandPalette authors them
// (agent/ssh/pipeline/theme/style rows are generated and left out). The guard
// test below fails if any of these stops existing in the component, so the
// ranking cases cannot quietly drift onto a list the user never sees.
const COMMANDS = [
    "Go to Mission",
    "Go to Terminal",
    "Go to Browser",
    "Go to Editor",
    "Go to Tasks",
    "New terminal (shell)",
    "Layout: Tabs",
    "Layout: Grid",
    "Live board - every terminal across projects, approve or deny without opening one",
    "Recent project - flip back",
    "Search across projects",
    "Jump to the agent waiting longest",
    "Review with agents… — reviewers read the diff (uses agent sessions)",
    "Zoom the focused pane",
    "Split right",
    "Split down",
    "Reopen the last closed session",
    "Open prompt composer",
    "AI usage — tokens & cost",
    "Edit pipelines…",
    "Open Settings",
    "Open folder…",
    "Extend agent — skills & agents…",
    "Worktrees - new agent in a worktree",
    "Diff — uncommitted changes in the active project",
    "Open activity feed",
    "Keyboard shortcuts (F1)"
]

const id = (s: string): string => s
const top = (q: string): string | undefined => rankByTier(COMMANDS, q, id)[0]

describe("palette command titles fixture", () => {
    it("every title is still authored in CommandPalette.tsx", () => {
        const here = dirname(fileURLToPath(import.meta.url))
        const comp = join(here, "../src/renderer/src/components")
        const src = readFileSync(join(comp, "CommandPalette.tsx"), "utf8")
        const views = readFileSync(join(comp, "ViewKeys.tsx"), "utf8")
        for (const t of COMMANDS) {
            if (t.startsWith("Go to ")) {
                // Built as "Go to " + v.name over DECK_VIEWS: the prefix in the
                // palette, the name as a DECK_VIEWS entry.
                expect(src).toContain('title: "Go to " + v.name')
                expect(views, t).toContain(`name: "${t.slice(6)}"`)
            } else if (t.startsWith("Layout: ")) {
                expect(src).toContain('title: "Layout: " + l[0].toUpperCase() + l.slice(1)')
                expect(src, t).toContain(`"${t.slice(8).toLowerCase()}"`)
            } else {
                // As the authored `title:` property, not merely somewhere in a comment.
                expect(src, t).toMatch(new RegExp(`title: "${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`))
            }
        }
    })
})

describe("matchTier", () => {
    it("orders exact < prefix < word-start < substring < subsequence", () => {
        expect(matchTier("Open Settings", "open settings")).toBe(TIER_EXACT)
        expect(matchTier("Reopen the last closed session", "Reopen")).toBe(TIER_PREFIX)
        expect(matchTier("Reopen the last closed session", "last closed")).toBe(TIER_WORD_START)
        expect(matchTier("Reopen the last closed session", "pen th")).toBe(TIER_SUBSTRING)
        expect(matchTier(COMMANDS[8], "reopen")).toBe(TIER_SUBSEQUENCE)
    })

    it("is case-insensitive and ignores surrounding whitespace for the strong tiers", () => {
        expect(matchTier("Reopen the last closed session", "  REOPEN ")).toBe(TIER_PREFIX)
    })

    it("word-start splits the text on punctuation but never drops the query's", () => {
        expect(matchTier("AI usage — tokens & cost", "ai usage")).toBe(TIER_PREFIX)
        expect(matchTier("AI usage — tokens & cost", "usage tok")).toBe(TIER_WORD_START)
        expect(matchTier("Go to Terminal", "go term")).toBe(TIER_WORD_START)
        expect(matchTier("Keyboard shortcuts (F1)", "f1")).toBe(TIER_WORD_START)
        // A typed `-`, `.` or `&` must exist in the text: these used to
        // word-start-match text that had none.
        expect(matchTier("AI usage — tokens & cost", "ai-usage")).toBeNull()
        expect(matchTier("env notes", ".env")).toBeNull()
        expect(matchTier("a b", "a&b")).toBeNull()
        expect(matchTier("copy .env file", ".env")).toBe(TIER_SUBSTRING)
    })

    it("a decomposed accent does not split a word", () => {
        const nfd = "cafe\u0301 notes"
        expect(matchTier(nfd, "notes")).toBe(TIER_WORD_START)
        expect(matchTier(nfd, "cafe\u0301")).toBe(TIER_PREFIX)
        expect(matchTier("my cafe\u0301", "cafe\u0301")).toBe(TIER_WORD_START)
    })

    it("still finds scattered-letter abbreviations, and rejects non-matches", () => {
        expect(matchTier("Go to Terminal", "gtt")).toBe(TIER_SUBSEQUENCE)
        expect(matchTier("Go to Terminal", "xyz")).toBeNull()
        // A typed space must still be a space somewhere in the text.
        expect(matchTier("Gototerminal", "go t")).toBeNull()
    })

    it("an empty query matches everything", () => {
        expect(matchTier("anything", "")).toBe(TIER_EXACT)
        expect(matchTier("anything", "   ")).toBe(TIER_EXACT)
    })
})

describe("rankByTier over the real command list", () => {
    it("Reopen runs Reopen, not Live board (round-8 QA bug 2)", () => {
        expect(top("Reopen")).toBe("Reopen the last closed session")
        expect(top("reop")).toBe("Reopen the last closed session")
        // Live board still matches - it is listed, just after the real hit.
        expect(rankByTier(COMMANDS, "Reopen", id)).toContain(COMMANDS[8])
    })

    it("prefix and word-start hits beat scattered matches in long titles", () => {
        expect(top("open")).toBe("Open prompt composer")
        expect(top("settings")).toBe("Open Settings")
        expect(top("zoom")).toBe("Zoom the focused pane")
        expect(top("worktree")).toBe("Worktrees - new agent in a worktree")
        expect(top("usage")).toBe("AI usage — tokens & cost")
        expect(top("diff")).toBe("Diff — uncommitted changes in the active project")
        expect(top("board")).toBe(COMMANDS[8])
    })

    it("keeps authored order inside a tier", () => {
        const goTo = rankByTier(COMMANDS, "go to", id).slice(0, 5)
        expect(goTo).toEqual(["Go to Mission", "Go to Terminal", "Go to Browser", "Go to Editor", "Go to Tasks"])
        expect(rankByTier(COMMANDS, "", id)).toEqual(COMMANDS)
    })

    it("scattered letters strewn across a long title no longer match (ux 2027-01-01 #5)", () => {
        const live = COMMANDS[8]
        // Each pair: the query, the strangers it used to list above the real hit.
        expect(matchTier(live, "mcp")).toBeNull()
        expect(matchTier("Zoom the focused pane", "mcp")).toBeNull()
        // "Open prompt composer" keeps m-p-t-c-o-m-p inside 7 characters. That
        // stayed listed under the old 3-per-letter cap; a 3-letter query now
        // allows 5 (ux 2027-01-05 #6), so it goes too.
        expect(matchTier("Open prompt composer", "mcp")).toBeNull()
        expect(matchTier("Diff — uncommitted changes in the active project", "mcp")).toBeNull()
        expect(matchTier(live, "ssh")).toBeNull()
        expect(matchTier("Review with agents… — reviewers read the diff (uses agent sessions)", "ssh")).toBeNull()
        expect(matchTier("Keep shell output between runs", "hook")).toBeNull()
        expect(matchTier("Keep shell output between runs", "tunnel")).toBeNull()
        // `port` over "Style: Modern Pro (current)" spans 12: inside the old
        // cap of 14, outside the short-query cap of 6.
        expect(matchTier("Style: Modern Pro (current)", "port")).toBeNull()
        expect(rankByTier(COMMANDS, "mcp", id)).toEqual([])
        expect(rankByTier(COMMANDS, "ssh", id)).toEqual([])
    })

    it("the real hits for those queries still match", () => {
        expect(matchTier("Settings: MCP", "mcp")).toBe(TIER_WORD_START)
        expect(matchTier("Settings: SSH", "ssh")).toBe(TIER_WORD_START)
        expect(matchTier("Remote access port", "port")).toBe(TIER_WORD_START)
        expect(matchTier("Dev Tunnel sign-in", "tunnel")).toBe(TIER_WORD_START)
    })

    it("an acronym is exempt from the span cap; a tight scatter is inside it", () => {
        expect(matchTier("Terminal font size", "tfs")).toBe(TIER_SUBSEQUENCE)
        expect(matchTier("Reopen the last closed session", "rtlcs")).toBe(TIER_SUBSEQUENCE)
        // Up to SHORT_QUERY letters: length + 2.
        expect(maxSubsequenceSpan("aek")).toBe(5)
        expect(matchTier("abcdef", "aef")).toBe(TIER_SUBSEQUENCE) // span 5 <= 5
        expect(matchTier("abcdefg", "aeg")).toBeNull() // span 6 > 5
        expect(matchTier("abcdefghijk", "aek")).toBeNull() // span 10: inside the old cap of 11
        // Longer queries keep three per letter plus two.
        expect(maxSubsequenceSpan("aeimr")).toBe(17)
        expect(matchTier("abcdefghijklmnopqr", "aeimr")).toBe(TIER_SUBSEQUENCE) // span 17
        expect(matchTier("abcdefghijklmnopqrs", "aeims")).toBeNull() // span 18
    })

    it("an acronym's runs may be longer than one letter, under the same word-skip cap", () => {
        // g, t, then "te": seven characters, three word starts.
        expect(matchTier("Go to Terminal", "gte")).toBe(TIER_SUBSEQUENCE)
        expect(matchTier("Terminal font size", "tefosi")).toBe(TIER_SUBSEQUENCE)
        // A run must START a word: the "i" of "editor" does not.
        expect(matchTier("Go to Editor", "git")).toBeNull()
        // Two words skipped between runs is still refused.
        expect(matchTier("axxxx bxxxx cxxxx dxxxx", "adx")).toBeNull()
    })

    it("an acronym may skip at most one word between initials (review 0.27 #2)", () => {
        // b-oard, then a-cross and p-rojects two and three words on: strewn, not an acronym.
        expect(matchTier(COMMANDS[8], "bap")).toBeNull()
        expect(matchTier("Live board - every terminal across projects", "bap")).toBeNull()
        expect(rankByTier(COMMANDS, "bap", id)).not.toContain(COMMANDS[8])
        // Adjacent initials, and one skipped word ("to"), still match.
        expect(matchTier("Terminal font size", "tfs")).toBe(TIER_SUBSEQUENCE)
        expect(matchTier("Go to Terminal", "gt")).not.toBeNull()
        // Long words, so the character-span test cannot match these by itself.
        const five = "axxxx bxxxx cxxxx dxxxx exxxx"
        expect(matchTier(five, "ac")).toBe(TIER_SUBSEQUENCE) // skips one word
        expect(matchTier(five, "ad")).toBeNull() // skips two
        // A later start can be the tight one: the first `a` has no `c` near it.
        expect(matchTier("axxxx qxxxx wxxxx zxxxx axxxx cxxxx", "ac")).toBe(TIER_SUBSEQUENCE)
    })

    it("short queries list the rows that say the word, not scattered letters (ux 2027-01-05 #6)", () => {
        // `git` listed Go to Editor, Jump to the agent waiting longest and Diff
        // ahead of every Git row; none of them says git.
        expect(rankByTier(COMMANDS, "git", id)).toEqual([])
        expect(matchTier("Go to Editor", "git")).toBeNull()
        expect(matchTier("Jump to the agent waiting longest", "git")).toBeNull()
        expect(matchTier("Diff — uncommitted changes in the active project", "git")).toBeNull()
        // So the first rows a `git` query renders are the Settings ones that say Git.
        const settings = rankSettingRows(paletteSettingRows(true), "git", 8)
        expect(settings.length).toBeGreaterThan(0)
        for (const r of settings) expect(r.hay.toLowerCase()).toContain("git")
        expect(settings.map((r) => r.title)).toContain("Settings: Git")
        // `pane` ranks the pane command first.
        expect(top("pane")).toBe("Zoom the focused pane")
        // `split` finds both split commands.
        expect(rankByTier(COMMANDS, "split", id).slice(0, 2)).toEqual(["Split right", "Split down"])
    })

    it("a word's consonant skeleton reaches it (review ux 0.27.4)", () => {
        expect(matchTier("Open Settings", "stg")).toBe(TIER_SKELETON)
        expect(matchTier("Settings: Shortcuts", "sc")).toBe(TIER_SKELETON)
        expect(matchTier("Keyboard shortcuts (F1)", "sc")).toBe(TIER_SKELETON)
        expect(matchTier("Go to Terminal", "tmnl")).toBe(TIER_SKELETON)
        expect(matchTier("Open prompt composer", "cmpr")).toBe(TIER_SKELETON)
        expect(top("stg")).toBe("Open Settings")
        // `sc` is also "search": both are listed, in authored order.
        expect(rankByTier(COMMANDS, "sc", id)).toContain("Keyboard shortcuts (F1)")
        expect(rankSettingRows(paletteSettingRows(true), "stg", 8).length).toBeGreaterThan(0)
        expect(rankSettingRows(paletteSettingRows(true), "sc", 8).map((r) => r.title)).toContain("Settings: Shortcuts")
    })

    it("the skeleton stays inside one word, from its first letter, with no vowel typed", () => {
        // Anchored: "abstracting" holds t-c-g (span 7), but does not start with t.
        expect(matchTier("abstracting", "tcg")).toBeNull()
        // One word: m from nothing, c from "composer", p from "prompt".
        expect(matchTier("Open prompt composer", "mcp")).toBeNull()
        // A vowel after the first letter is a word being typed, so the caps hold.
        expect(matchTier("abcdefghijk", "aek")).toBeNull()
        expect(matchTier("Go to Editor", "git")).toBeNull()
        expect(matchTier("Style: Modern Pro (current)", "port")).toBeNull()
        // Not across a word boundary either: s-t-g over "set tag".
        expect(matchTier("set xx tag", "stg")).toBeNull()
        // And a path's skeleton is still not a project match.
        expect(namePathTier("shop", "D:\\Settings\\shop", "stg")).toBeNull()
    })

    it("abbreviations keep working", () => {
        expect(top("gtt")).toBe("Go to Terminal")
        expect(top("gte")).toBe("Go to Terminal") // authored order breaks the tie with "Go to Editor"
    })
})

describe("namePathTier (project rows)", () => {
    const path = "D:\\Personal\\ux5proj\\plain-shop"
    it("does not match a path's scattered letters (ux 2027-01-05 #6)", () => {
        // p-a-n-e is spread over "Personal" and "plain": in a path that is noise.
        expect(namePathTier("ux5-plain", "D:\\Personal\\aaa\\pxaxnxe", "pane")).toBeNull()
        expect(namePathTier("ux5-plain", path, "pane")).toBeNull()
    })
    it("still matches a folder name typed contiguously, and the name any way", () => {
        expect(namePathTier("shop", path, "ux5proj")).toBe(TIER_WORD_START)
        expect(namePathTier("shop", path, "proj")).toBe(TIER_SUBSTRING)
        expect(namePathTier("ux5-plain", path, "plain")).toBe(TIER_WORD_START)
        expect(namePathTier("devdeck", path, "dvd")).toBe(TIER_SKELETON)
    })
    it("takes the better of the two", () => {
        expect(namePathTier("shop", "D:\\shop", "shop")).toBe(TIER_EXACT)
    })
})

describe("filterMatches", () => {
    it("filters without reordering (sessions and projects keep their own order)", () => {
        const rows = ["zeta reopen-ish", "reopen", "nope", "r e o p e n"]
        expect(filterMatches(rows, "reopen", id)).toEqual(["zeta reopen-ish", "reopen", "r e o p e n"])
    })
})

describe("bestRowIndex", () => {
    it("lands on the first row with the best tier across sections", () => {
        // A project whose path holds r..e..o..p..e..n scattered, then commands.
        const rows = ["devdeck D:\\Personal\\repos\\open", "Reopen the last closed session", COMMANDS[8]]
        expect(bestRowIndex(rows, "Reopen", id)).toBe(1)
    })

    it("ties go to the earlier row, so a session keeps the cursor on an equal match", () => {
        expect(bestRowIndex(["reopen-fix · devdeck", "Reopen the last closed session"], "reopen", id)).toBe(0)
    })

    it("uses the real row hay shapes: session `name project leaf`, project `name path`, command title", () => {
        const rows = [
            "claude devdeck fix-palette", // session: sessionName projectName leaf
            "devdeck D:\\Personal\\Personal Projects\\Products\\devdeck", // project: name path
            ...COMMANDS
        ]
        // `open` scatters through nothing here, but `reop` reaches only the command.
        expect(rows[bestRowIndex(rows, "reop", id)]).toBe("Reopen the last closed session")
        // A session whose leaf starts with the query takes the cursor on a tie with commands.
        expect(bestRowIndex(rows, "fix", id)).toBe(0)
        // The project's name is a prefix match: it beats a command's word-start.
        expect(bestRowIndex(rows, "devdeck", id)).toBe(1)
    })

    it("is 0 when nothing matches", () => {
        expect(bestRowIndex(["a", "b"], "zzz", id)).toBe(0)
    })
})
