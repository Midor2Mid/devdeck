import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import {
    matchTier,
    rankByTier,
    filterMatches,
    bestRowIndex,
    TIER_EXACT,
    TIER_PREFIX,
    TIER_WORD_START,
    TIER_SUBSTRING,
    TIER_SUBSEQUENCE
} from "../src/renderer/src/paletteMatch"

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
        const src = readFileSync(join(here, "../src/renderer/src/components/CommandPalette.tsx"), "utf8")
        // "Go to X" and "Layout: X" are built from a prefix + name.
        const literal = (t: string): string =>
            t.startsWith("Go to ") && t !== "Go to Tasks" ? "\"Go to \"" : t.startsWith("Layout: ") ? "\"Layout: \"" : t
        for (const t of COMMANDS) expect(src, t).toContain(literal(t))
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

    it("word-start ignores punctuation on both sides", () => {
        expect(matchTier("AI usage — tokens & cost", "ai-usage")).toBe(TIER_WORD_START)
        expect(matchTier("Go to Terminal", "go term")).toBe(TIER_WORD_START)
        expect(matchTier("Keyboard shortcuts (F1)", "f1")).toBe(TIER_WORD_START)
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

    it("abbreviations keep working", () => {
        expect(top("gtt")).toBe("Go to Terminal")
        expect(top("gte")).toBe("Go to Terminal") // authored order breaks the tie with "Go to Editor"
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

    it("is 0 when nothing matches", () => {
        expect(bestRowIndex(["a", "b"], "zzz", id)).toBe(0)
    })
})
